#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <ModbusMaster.h>
#include <SPI.h>
#include <SdFat.h>
#include <time.h>

#define ONE_WIRE_BUS 4
#define PH_SENSOR_PIN 1
#define DO_RX_PIN 16
#define DO_TX_PIN 11
#define DO_SLAVE_ID 1
#define SD_CS_PIN 10
#define SD_MOSI_PIN 14
#define SD_SCK_PIN 12
#define SD_MISO_PIN 13
#define WIFI_SETUP_BUTTON_PIN 0

const char* HYDROSENSE_API_URL =
  "https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api/v1/ingest/readings";
const char* LIVE_API_URL =
  "https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api/v1/ingest/live";
const char* HARDWARE_API_KEY =
  "hydrosense_hardware_2026_fixed_7f3d2a91";
const char* THRESHOLDS_URL =
  "https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api/v1/hardware/thresholds";
const char* HEARTBEAT_URL =
  "https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api/v1/hardware/heartbeat";
const char* COMMANDS_URL =
  "https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api/v1/hardware/commands";
const char* COMMAND_RESULT_URL =
  "https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api/v1/hardware/commands/result";
const char* API_ROOT_CA = R"EOF(
-----BEGIN CERTIFICATE-----
MIIDdTCCAl2gAwIBAgILBAAAAAABFUtaw5QwDQYJKoZIhvcNAQEFBQAwVzELMAkGA1UEBhMC
QkUxGTAXBgNVBAoTEEdsb2JhbFNpZ24gbnYtc2ExEDAOBgNVBAsTB1Jvb3QgQ0ExGzAZBgNV
BAMTEkdsb2JhbFNpZ24gUm9vdCBDQTAeFw05ODA5MDExMjAwMDBaFw0yODAxMjgxMjAwMDBa
MFcxCzAJBgNVBAYTAkJFMRkwFwYDVQQKExBHbG9iYWxTaWduIG52LXNhMRAwDgYDVQQLEwdS
b290IENBMRswGQYDVQQDExJHbG9iYWxTaWduIFJvb3QgQ0EwggEiMA0GCSqGSIb3DQEBAQUA
A4IBDwAwggEKAoIBAQDaDuaZjc6j40+Kfvvxi4Mla+pIH/EqsLmVEQS98GPR4mdmzxzdzxtI
K+6NiY6arymAZavpxy0Sy6scTHAHoT0KMM0VjU/43dSMUBUc71DuxC73/OlS8pF94G3VNTCO
XkNz8kHp1Wrjsok6Vjk4bwY8iGlbKk3Fp1S4bInMm/k8yuX9ifUSPJJ4ltbcdG6TRGHRjcdG
snUOhugZitVtbNV4FpWi6cgKOOvyJBNPc1STE4U6G7weNLWLBYy5d4ux2x8gkasJU26Qzns3
dLlwR5EiUWMWea6xrkEmCMgZK9FGqkjWZCrXgzT/LCrBbBlDSgeF59N89iFo7+ryUp9/k5DP
AgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQWBBRg
e2YaRQ2XyolQL30EzTSo//z9SzANBgkqhkiG9w0BAQUFAAOCAQEA1nPnfE920I2/7LqivjTF
KDK1fPxsnCwrvQmeU79rXqoRSLblCKOzyj1hTdNGCbM+w6DjY1Ub8rrvrTnhQ7k4o+YviiY7
76BQVvnGCv04zcQLcFGUl5gE38NflNUVyRRBnMRddWQVDf9VMOyGj/8N7yy5Y0b2qvzfvGn9
LhJIZJrglfCm7ymPAbEVtQwdpf5pLGkkeB6zpxxxYu7KyJesF12KwvhHhm4qxFYxldBniYUr
+WymXUadDKqC5JlR3XC321Y9YeRq4VzW9v493kHMB65jUr9TU/Qr6cf9tveCX4XSQRjbgbME
HMUfpIBvFSDJ3gyICh3WZlXi/EjJKSZp4A==
-----END CERTIFICATE-----
)EOF";

const float CAL_SLOPE = -6.1702;
const float CAL_INTERCEPT = 22.2794;
const int NUM_PH_SAMPLES = 20;
const unsigned long SAMPLE_INTERVAL_MS = 15UL * 1000UL;
const unsigned long REGULAR_READING_INTERVAL_MS = 60UL * 60UL * 1000UL;

// Saved sensor calculation reference:
// DS18B20 temperature = raw 16-bit register / 16.0.
// pH voltage = (ADC moving average / 4095) * 3.3.
// pH = (-5.689 * pH voltage) + 21.08.
// DO saturation/concentration/probe temperature = two-register IEEE-754 float.

class ModbusDiagnosticStream : public Stream {
 public:
  explicit ModbusDiagnosticStream(HardwareSerial& serial) : serial_(serial) {}

  void startTransaction() {
    count_ = 0;
    truncated_ = false;
    transmitting_ = false;
  }

  int available() override { return serial_.available(); }
  int peek() override { return serial_.peek(); }
  void flush() override { serial_.flush(); }

  int read() override {
    int value = serial_.read();
    if (transmitting_ && value >= 0) {
      if (count_ < sizeof(received_)) {
        received_[count_++] = static_cast<uint8_t>(value);
      } else {
        truncated_ = true;
      }
    }
    return value;
  }

  size_t write(uint8_t value) override {
    transmitting_ = true;
    return serial_.write(value);
  }

  void printReceived() const {
    Serial.print("DO received bytes:");
    if (count_ == 0) Serial.print(" none");
    for (size_t i = 0; i < count_; ++i) Serial.printf(" %02X", received_[i]);
    if (truncated_) Serial.print(" ...");
    Serial.println();
  }

 private:
  HardwareSerial& serial_;
  uint8_t received_[32];
  size_t count_ = 0;
  bool truncated_ = false;
  bool transmitting_ = false;
};

OneWire* oneWire = nullptr;
DallasTemperature* sensors = nullptr;
ModbusMaster* modbusDO = nullptr;
HardwareSerial SerialDO(1);
ModbusDiagnosticStream doStream(SerialDO);
Preferences preferences;
SdFs storage;
WebServer provisionServer(80);
WebServer commandServer(8080);
DNSServer dnsServer;

String savedWifiSsid;
String savedWifiPassword;
String savedDeviceId;
bool provisioningMode = false;

float currentTemp = 0.0;
float currentPH = 0.0;
float currentDO_mgL = 0.0;
float currentDO_sat = 0.0;
float currentDO_temp = 0.0;
bool doValid = false;
bool tempValid = false;
bool sdReady = false;
bool thresholdsReady = false;
bool clockConfigured = false;
bool thresholdsRefreshed = false;
uint64_t nextSequence = 0;
unsigned long lastSample = 0;
unsigned long lastRegular = 0;
unsigned long lastSync = 0;
unsigned long lastThresholdRefresh = 0;
unsigned long lastHeartbeat = 0;
unsigned long lastCommandPoll = 0;
unsigned long lastMountAttempt = 0;
bool firstSample = true;
struct Threshold {
  bool hasMin;
  bool hasMax;
  float min;
  float max;
};
Threshold limits[3];

void readDS18B20();
void readPH();
void readDO();
float regsToFloat(uint16_t hi, uint16_t lo);
void initStorage();
void loadThresholds();
void refreshThresholds();
void sampleAndStore();
void replayOne();
bool findOldestRecord(char state, String& path, unsigned long& count);
bool highestStoredSequence(uint64_t& highest);
bool hardwareApiPost(const char* url, const String& body, String& response);
void connectSavedWiFi();
void loadDeviceId();
void startWiFiProvisioning();
void handleProvisioningRoot();
void handleProvisioningSave();
void handleProvisioningReset();
void handleProvisioningOptions();
bool writeModbusReg16(uint16_t address, uint16_t value);
bool writeModbusReg32(uint16_t address, uint32_t value);
bool calibrateDOZero();
bool calibrateDO100();
bool setSalinity(uint16_t salinityPPM);
void handleDOCmdRoot();
void handleDOCmdCalibrate();
void handleDOCmdSalinity();
void handleDOCmdPoll();

void setup() {
  Serial.begin(115200);
  delay(1000);
  unsigned long serialWaitStart = millis();
  while (!Serial && millis() - serialWaitStart < 3000) {
    delay(10);
  }
  Serial.println();
  Serial.println("HydroSense ESP32-S3 firmware started");
  Serial.printf("USB CDC status: %s\n", Serial ? "connected" : "not detected");
  pinMode(WIFI_SETUP_BUTTON_PIN, INPUT_PULLUP);
  bool forceWiFiSetup = digitalRead(WIFI_SETUP_BUTTON_PIN) == LOW;
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);
  loadDeviceId();
  initStorage();
  loadThresholds();

  oneWire = new OneWire(ONE_WIRE_BUS);
  sensors = new DallasTemperature(oneWire);
  sensors->begin();

  SerialDO.begin(4800, SERIAL_8N1, DO_RX_PIN, DO_TX_PIN);
  modbusDO = new ModbusMaster();
  modbusDO->begin(DO_SLAVE_ID, doStream);
  modbusDO->idle([]() { delay(1); });
  Serial.printf("DO Modbus: RX GPIO %d, TX GPIO %d, address %d, 4800 baud 8N1\n",
                DO_RX_PIN, DO_TX_PIN, DO_SLAVE_ID);

  if (forceWiFiSetup) {
    Serial.println("Wi-Fi setup button detected. Starting setup hotspot.");
  } else {
    connectSavedWiFi();
  }
  if (forceWiFiSetup || savedDeviceId.isEmpty() || savedWifiSsid.isEmpty()) {
    startWiFiProvisioning();
  }
}

void loop() {
  if (provisioningMode) {
    dnsServer.processNextRequest();
    provisionServer.handleClient();
    delay(10);
    return;
  }

  commandServer.handleClient();

  unsigned long now = millis();
  if (!sdReady && now - lastMountAttempt >= 60000) initStorage();
  if (WiFi.status() == WL_CONNECTED && !clockConfigured) {
    configTime(0, 0, "pool.ntp.org", "time.nist.gov");
    clockConfigured = true;
    initializeCommandServer();
  }
  if (WiFi.status() == WL_CONNECTED && time(nullptr) >= 1700000000 &&
      (lastHeartbeat == 0 || now - lastHeartbeat >= 60000)) {
    lastHeartbeat = now;
    StaticJsonDocument<256> heartbeat;
    heartbeat["deviceId"] = savedDeviceId;
    heartbeat["wifiRssi"] = WiFi.RSSI();
    heartbeat["storageAvailable"] = sdReady;
    String oldest;
    unsigned long pending;
    if (sdReady && findOldestRecord('p', oldest, pending)) heartbeat["pendingSyncCount"] = pending;
    else heartbeat["pendingSyncCount"] = nullptr;
    String body, response;
    serializeJson(heartbeat, body);
    if (hardwareApiPost(HEARTBEAT_URL, body, response)) Serial.println("Device heartbeat accepted.");
  }
  if (WiFi.status() == WL_CONNECTED && time(nullptr) >= 1700000000 &&
      now - lastCommandPoll >= 5000) {
    lastCommandPoll = now;
    pollRemoteCommand();
  }
  if (WiFi.status() == WL_CONNECTED && time(nullptr) >= 1700000000 &&
      (!thresholdsReady || !thresholdsRefreshed || now - lastThresholdRefresh >= 300000) &&
      now - lastThresholdRefresh >= 30000) {
    lastThresholdRefresh = now;
    refreshThresholds();
  }
  if (firstSample || now - lastSample >= SAMPLE_INTERVAL_MS) {
    firstSample = false;
    lastSample = now;
    sampleAndStore();
  }
  if (sdReady && thresholdsReady && WiFi.status() == WL_CONNECTED &&
      time(nullptr) >= 1700000000 && now - lastSync >= 5000) {
    lastSync = now;
    replayOne();
  }
  delay(10);
}

void connectSavedWiFi() {
  preferences.begin("hydrosense", false);
  savedWifiSsid = preferences.getString("wifi_ssid", "");
  savedWifiPassword = preferences.getString("wifi_password", "");
  preferences.end();

  if (savedWifiSsid.isEmpty()) {
    Serial.println("No saved Wi-Fi credentials. Starting setup hotspot.");
    return;
  }

  WiFi.mode(WIFI_STA);
  WiFi.begin(savedWifiSsid.c_str(), savedWifiPassword.c_str());
  Serial.print("Connecting to saved Wi-Fi");
  unsigned long started = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - started < 15000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  Serial.println(WiFi.status() == WL_CONNECTED ? "Wi-Fi connected" : "Saved Wi-Fi connection failed");
  WiFi.setAutoReconnect(true);
}

void loadDeviceId() {
  preferences.begin("hydrosense", true);
  savedDeviceId = preferences.getString("device_id", "");
  preferences.end();
  savedDeviceId.trim();
}

void startWiFiProvisioning() {
  provisioningMode = true;
  WiFi.disconnect();
  WiFi.mode(WIFI_AP);

  uint64_t mac = ESP.getEfuseMac();
  char suffix[5];
  snprintf(suffix, sizeof(suffix), "%04X", static_cast<uint16_t>(mac & 0xFFFF));
  String apName = String("HydroSense-Setup-") + suffix;
  WiFi.softAP(apName.c_str(), "hydrosense");

  dnsServer.start(53, "*", WiFi.softAPIP());
  provisionServer.on("/", HTTP_GET, handleProvisioningRoot);
  provisionServer.on("/save", HTTP_POST, handleProvisioningSave);
  provisionServer.on("/reset", HTTP_POST, handleProvisioningReset);
  provisionServer.on("/save", HTTP_OPTIONS, handleProvisioningOptions);
  provisionServer.on("/generate_204", HTTP_GET, handleProvisioningRoot);
  provisionServer.on("/hotspot-detect.html", HTTP_GET, handleProvisioningRoot);
  provisionServer.onNotFound(handleProvisioningRoot);
  provisionServer.begin();

  Serial.println("Wi-Fi setup hotspot started");
  Serial.printf("Network: %s\n", apName.c_str());
  Serial.println("Password: hydrosense");
  Serial.printf("Setup page: http://%s\n", WiFi.softAPIP().toString().c_str());
}

void handleProvisioningRoot() {
  provisionServer.send(200, "text/html",
    "<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
    "<title>HydroSense Wi-Fi Setup</title></head><body style=\"font-family:Arial;max-width:420px;margin:40px auto;padding:0 20px\">"
    "<h2>HydroSense Wi-Fi Setup</h2>"
    "<form method=\"POST\" action=\"/save\">"
    "<label>Tank device ID</label><br><input name=\"device_id\" value=\"" + savedDeviceId + "\" placeholder=\"HS-001\" required style=\"width:100%;padding:10px;margin:8px 0 16px\">"
    "<label>Wi-Fi network</label><br><input name=\"ssid\" required style=\"width:100%;padding:10px;margin:8px 0 16px\">"
    "<label>Wi-Fi password</label><br><input name=\"password\" type=\"password\" required style=\"width:100%;padding:10px;margin:8px 0 16px\">"
    "<button type=\"submit\" style=\"width:100%;padding:12px;background:#1677a8;color:white;border:0\">Connect ESP32</button>"
    "</form><form method=\"POST\" action=\"/reset\" style=\"margin-top:12px\"><button type=\"submit\">Clear saved Wi-Fi</button></form>"
    "</body></html>");
}

void handleProvisioningSave() {
  String ssid = provisionServer.arg("ssid");
  String password = provisionServer.arg("password");
  String deviceId = provisionServer.arg("device_id");
  ssid.trim();
  deviceId.trim();
  provisionServer.sendHeader("Access-Control-Allow-Origin", "*");
  provisionServer.sendHeader("Access-Control-Allow-Headers", "Content-Type");

  if (ssid.isEmpty()) {
    provisionServer.send(400, "text/plain", "Wi-Fi network is required.");
    return;
  }
  if (deviceId.isEmpty()) {
    provisionServer.send(400, "text/plain", "Tank device ID is required.");
    return;
  }

  preferences.begin("hydrosense", false);
  preferences.putString("wifi_ssid", ssid);
  preferences.putString("wifi_password", password);
  preferences.putString("device_id", deviceId);
  preferences.end();

  provisionServer.send(200, "text/html",
    "<h2>Wi-Fi saved</h2><p>The ESP32 will restart and connect automatically.</p>");
  Serial.printf("Saved Wi-Fi network: %s\n", ssid.c_str());
  Serial.printf("Saved tank device ID: %s\n", deviceId.c_str());
  delay(1000);
  ESP.restart();
}

void handleProvisioningOptions() {
  provisionServer.sendHeader("Access-Control-Allow-Origin", "*");
  provisionServer.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  provisionServer.sendHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  provisionServer.send(204);
}

void handleProvisioningReset() {
  preferences.begin("hydrosense", false);
  preferences.clear();
  preferences.end();
  provisionServer.send(200, "text/html",
    "<h2>Saved Wi-Fi cleared</h2><p>The ESP32 will restart.</p>");
  delay(1000);
  ESP.restart();
}

void handleDOCmdRoot() {
  String html = R"(
<html>
<head><title>HydroSense DO Control</title></head>
<body>
<h2>DO Sensor Control</h2>
<p><a href="/do/poll">Poll DO now</a></p>
<p><a href="/do/calibrate?type=zero">Calibrate Zero-Point (0x1010=0x0001)</a></p>
<p><a href="/do/calibrate?type=100">Calibrate 100% Saturation (0x1010=0x0002)</a></p>
<p><a href="/do/salinity?ppm=0">Set Salinity to 0 PPM (0x1020=0x0000)</a></p>
<p>Last DO reading: )";
  if (doValid) {
    char buf[256];
    snprintf(buf, sizeof(buf), "%.2f mg/L (%.2f%% sat, %.2f°C)", 
             currentDO_mgL, currentDO_sat, currentDO_temp);
    html += buf;
  } else {
    html += "(invalid)";
  }
  html += R"(</p>
</body>
</html>
)";
  commandServer.send(200, "text/html", html);
}

void handleDOCmdPoll() {
  readDO();
  String response = "{\"status\":\"";
  if (doValid) {
    char buf[256];
    snprintf(buf, sizeof(buf), 
             "ok\",\"doMgL\":%.2f,\"saturation\":%.2f,\"temperature\":%.2f}", 
             currentDO_mgL, currentDO_sat, currentDO_temp);
    response += buf;
  } else {
    response += "failed\"}";
  }
  commandServer.send(200, "application/json", response);
}

void handleDOCmdCalibrate() {
  String type = commandServer.arg("type");
  String response;
  
  if (type == "zero") {
    if (calibrateDOZero()) {
      response = "{\"status\":\"ok\",\"message\":\"Zero-point calibration initiated\"}";
      commandServer.send(200, "application/json", response);
    } else {
      response = "{\"status\":\"error\",\"message\":\"Calibration command failed\"}";
      commandServer.send(500, "application/json", response);
    }
  } else if (type == "100") {
    if (calibrateDO100()) {
      response = "{\"status\":\"ok\",\"message\":\"100% saturation calibration initiated\"}";
      commandServer.send(200, "application/json", response);
    } else {
      response = "{\"status\":\"error\",\"message\":\"Calibration command failed\"}";
      commandServer.send(500, "application/json", response);
    }
  } else {
    response = "{\"status\":\"error\",\"message\":\"Invalid type parameter (use 'zero' or '100')\"}";
    commandServer.send(400, "application/json", response);
  }
}

void handleDOCmdSalinity() {
  if (!commandServer.hasArg("ppm")) {
    commandServer.send(400, "application/json", "{\"status\":\"error\",\"message\":\"Missing ppm parameter\"}");
    return;
  }
  
  int ppm = commandServer.arg("ppm").toInt();
  if (ppm < 0 || ppm > 65535) {
    commandServer.send(400, "application/json", "{\"status\":\"error\",\"message\":\"PPM must be 0-65535\"}");
    return;
  }
  
  if (setSalinity((uint16_t)ppm)) {
    char buf[256];
    snprintf(buf, sizeof(buf), "{\"status\":\"ok\",\"message\":\"Salinity set to %d PPM\"}", ppm);
    commandServer.send(200, "application/json", buf);
  } else {
    commandServer.send(500, "application/json", "{\"status\":\"error\",\"message\":\"Salinity command failed\"}");
  }
}

bool commandServerInitialized = false;

void initializeCommandServer() {
  if (commandServerInitialized) return;
  commandServer.on("/", HTTP_GET, handleDOCmdRoot);
  commandServer.on("/do/poll", HTTP_GET, handleDOCmdPoll);
  commandServer.on("/do/calibrate", HTTP_GET, handleDOCmdCalibrate);
  commandServer.on("/do/salinity", HTTP_GET, handleDOCmdSalinity);
  commandServer.begin();
  commandServerInitialized = true;
  Serial.println("Command server started on port 8080");
}



void readDS18B20() {
  if (!sensors) {
    tempValid = false;
    Serial.println("DS18B20 temperature sensor is not initialized");
    return;
  }
  sensors->requestTemperatures();
  currentTemp = sensors->getTempCByIndex(0);
  tempValid = isfinite(currentTemp) && currentTemp != DEVICE_DISCONNECTED_C;
  if (!tempValid) {
    Serial.println("DS18B20 temperature sensor disconnected or read failed");
  } else {
    Serial.printf("Water temperature: %.2f C\n", currentTemp);
  }
}

void readPH() {
  long rawSum = 0;
  for (int i = 0; i < NUM_PH_SAMPLES; i++) {
    rawSum += analogRead(PH_SENSOR_PIN);
    delay(2);
  }
  float rawAverage = (float)rawSum / NUM_PH_SAMPLES;
  float voltage = (rawAverage / 4095.0) * 3.3;
  currentPH = (CAL_SLOPE * voltage) + CAL_INTERCEPT;
  Serial.printf("pH: %.2f | ADC: %.1f | Estimated voltage: %.3f V\n", currentPH, rawAverage, voltage);
  if (!isfinite(currentPH) || currentPH < 0.0 || currentPH > 14.0) {
    Serial.println("pH reading is outside 0-14; check the probe, wiring and calibration.");
  }
}

uint8_t lastModbusResult = 0;

bool writeModbusReg16(uint16_t address, uint16_t value) {
  if (!modbusDO) {
    Serial.println("DO sensor is not initialized");
    lastModbusResult = 0xFF;
    return false;
  }
  while (SerialDO.available() > 0) SerialDO.read();
  delay(50);
  doStream.startTransaction();
  uint8_t result = modbusDO->writeSingleRegister(address, value);
  lastModbusResult = result;
  if (result == modbusDO->ku8MBSuccess) {
    Serial.printf("Modbus write to 0x%04X: 0x%04X (success)\n", address, value);
    return true;
  } else {
    Serial.printf("Modbus write to 0x%04X failed: 0x%02X\n", address, result);
    doStream.printReceived();
    return false;
  }
}

bool writeModbusReg32(uint16_t address, uint32_t value) {
  if (!modbusDO) {
    Serial.println("DO sensor is not initialized");
    return false;
  }
  while (SerialDO.available() > 0) SerialDO.read();
  delay(50);
  doStream.startTransaction();
  uint8_t result = modbusDO->setTransmitBuffer(0, (uint16_t)((value >> 16) & 0xFFFF));
  if (result == modbusDO->ku8MBSuccess) {
    result = modbusDO->setTransmitBuffer(1, (uint16_t)(value & 0xFFFF));
  }
  if (result == modbusDO->ku8MBSuccess) {
    result = modbusDO->writeMultipleRegisters(address, 2);
  }
  if (result == modbusDO->ku8MBSuccess) {
    Serial.printf("Modbus write to 0x%04X: 0x%08lX (success)\n", address, value);
    return true;
  } else {
    Serial.printf("Modbus write to 0x%04X failed: 0x%02X\n", address, result);
    doStream.printReceived();
    return false;
  }
}

bool calibrateDOZero() {
  Serial.println("Starting DO zero-point calibration (register 0x1010 = 0x0001)...");
  if (writeModbusReg16(0x1010, 0x0001)) {
    Serial.println("Zero-point calibration command sent. Wait 30-60 seconds for completion.");
    return true;
  }
  return false;
}

bool calibrateDO100() {
  Serial.println("Starting DO 100% saturation calibration (register 0x1010 = 0x0002)...");
  if (writeModbusReg16(0x1010, 0x0002)) {
    Serial.println("100% saturation calibration command sent. Wait 30-60 seconds for completion.");
    return true;
  }
  return false;
}

bool setSalinity(uint16_t salinityPPM) {
  Serial.printf("Setting salinity to %d PPM (register 0x1020)...\n", salinityPPM);
  if (writeModbusReg16(0x1020, salinityPPM)) {
    Serial.printf("Salinity set to %d PPM.\n", salinityPPM);
    return true;
  }
  return false;
}

void readDO() {
  if (!modbusDO) {
    doValid = false;
    Serial.println("DO sensor is not initialized");
    return;
  }
  while (SerialDO.available() > 0) SerialDO.read();
  delay(50);
  doStream.startTransaction();
  uint8_t result = modbusDO->readHoldingRegisters(0x0000, 6);
  if (result == modbusDO->ku8MBSuccess) {
    currentDO_sat = regsToFloat(modbusDO->getResponseBuffer(0), modbusDO->getResponseBuffer(1)) * 100.0;
    currentDO_mgL = regsToFloat(modbusDO->getResponseBuffer(2), modbusDO->getResponseBuffer(3));
    currentDO_temp = regsToFloat(modbusDO->getResponseBuffer(4), modbusDO->getResponseBuffer(5));
    doValid = true;
    Serial.printf("Dissolved oxygen: %.2f mg/L | Saturation: %.2f%% | DO probe temp: %.2f C\n",
                  currentDO_mgL, currentDO_sat, currentDO_temp);
  } else {
    doValid = false;
    Serial.printf("DO sensor Modbus read failed: 0x%02X\n", result);
    doStream.printReceived();
  }
}

float regsToFloat(uint16_t hi, uint16_t lo) {
  uint32_t raw = ((uint32_t)hi << 16) | lo;
  float value;
  memcpy(&value, &raw, sizeof(value));
  return value;
}

String recordPath(char state, uint64_t sequence) {
  char path[40];
  snprintf(path, sizeof(path), "/readings/%c%016llx.json", state, sequence);
  return String(path);
}

bool parseThresholds(const String& json) {
  StaticJsonDocument<768> doc;
  if (deserializeJson(doc, json) || !doc["thresholds"].is<JsonArray>()) return false;
  Threshold parsed[3] = {};
  bool seen[3] = {};
  for (JsonObject item : doc["thresholds"].as<JsonArray>()) {
    const char* name = item["parameter"];
    if (!name) return false;
    int index = strcmp(name, "temperature") == 0 ? 0 : strcmp(name, "do") == 0 ? 1 :
                strcmp(name, "ph") == 0 ? 2 : -1;
    if (index < 0 || seen[index]) return false;
    seen[index] = true;
    if (!item["min_value"].isNull()) {
      if (!item["min_value"].is<float>()) return false;
      parsed[index].min = item["min_value"];
      parsed[index].hasMin = isfinite(parsed[index].min);
      if (!parsed[index].hasMin) return false;
    }
    if (!item["max_value"].isNull()) {
      if (!item["max_value"].is<float>()) return false;
      parsed[index].max = item["max_value"];
      parsed[index].hasMax = isfinite(parsed[index].max);
      if (!parsed[index].hasMax) return false;
    }
    if (parsed[index].hasMin && parsed[index].hasMax && parsed[index].min > parsed[index].max) return false;
  }
  if (!seen[0] || !seen[1] || !seen[2]) return false;
  memcpy(limits, parsed, sizeof(limits));
  thresholdsReady = true;
  return true;
}

void loadThresholds() {
  if (!preferences.begin("sdlog", true)) {
    Serial.println("Cannot read cached thresholds from flash.");
    return;
  }
  String cached = preferences.getString("thresholds", "");
  preferences.end();
  if (!cached.isEmpty() && parseThresholds(cached)) {
    Serial.println("Loaded cached alert thresholds.");
  } else {
    Serial.println("No valid cached thresholds; recordings will wait for threshold synchronization.");
  }
}

void pollRemoteCommand() {
  StaticJsonDocument<128> request;
  request["deviceId"] = savedDeviceId;
  String body, response;
  serializeJson(request, body);
  if (!hardwareApiPost(COMMANDS_URL, body, response)) return;

  StaticJsonDocument<384> reply;
  if (deserializeJson(reply, response) || reply["command"].isNull()) return;
  const char* id = reply["command"]["id"];
  const char* type = reply["command"]["type"];
  if (!id || !type) return;

  bool ok = false;
  char failure[64];
  snprintf(failure, sizeof(failure), "Unknown command");
  const char* message = failure;
  if (strcmp(type, "do_calibrate_zero") == 0) {
    ok = calibrateDOZero();
    if (ok) message = "Zero-point calibration initiated";
    else snprintf(failure, sizeof(failure), "Zero calibration failed (Modbus 0x%02X)", lastModbusResult);
  } else if (strcmp(type, "do_calibrate_100") == 0) {
    ok = calibrateDO100();
    if (ok) message = "100% saturation calibration initiated";
    else snprintf(failure, sizeof(failure), "100%% calibration failed (Modbus 0x%02X)", lastModbusResult);
  } else if (strcmp(type, "do_salinity") == 0) {
    long ppm = reply["command"]["value"] | -1L;
    if (ppm >= 0 && ppm <= 65535) {
      ok = setSalinity((uint16_t)ppm);
      if (ok) message = "Salinity updated";
      else snprintf(failure, sizeof(failure), "Salinity update failed (Modbus 0x%02X)", lastModbusResult);
    } else {
      snprintf(failure, sizeof(failure), "Invalid salinity value");
    }
  }
  Serial.printf("Remote command %s: %s\n", type, message);

  StaticJsonDocument<384> result;
  result["deviceId"] = savedDeviceId;
  result["commandId"] = id;
  result["success"] = ok;
  result["message"] = message;
  String resultBody, resultResponse;
  serializeJson(result, resultBody);
  bool reported = false;
  for (int attempt = 0; attempt < 3 && !reported; attempt++) {
    reported = hardwareApiPost(COMMAND_RESULT_URL, resultBody, resultResponse);
    if (!reported) delay(1000);
  }
  if (!reported) Serial.println("Could not report remote command result.");
}

void refreshThresholds() {
  StaticJsonDocument<128> request;
  request["deviceId"] = savedDeviceId;
  String body, response;
  serializeJson(request, body);
  if (!hardwareApiPost(THRESHOLDS_URL, body, response)) return;
  if (!parseThresholds(response)) {
    Serial.println("Invalid threshold response; retaining previous thresholds.");
    return;
  }
  thresholdsRefreshed = true;
  if (!preferences.begin("sdlog", false)) {
    Serial.println("Cannot open threshold cache; thresholds are available only until restart.");
    return;
  }
  size_t written = preferences.putString("thresholds", response);
  preferences.end();
  if (written != response.length()) {
    Serial.println("Could not persist thresholds; offline alert checks may be unavailable after restart.");
  }
}

bool recoverTempRecord() {
  const char* temporary = "/readings/temp.json";
  if (!storage.exists(temporary)) return true;
  FsFile file = storage.open(temporary, O_RDONLY);
  if (!file) return false;
  StaticJsonDocument<768> record;
  DeserializationError error = deserializeJson(record, file);
  file.close();
  const char* seq = record["sequence"];
  if (error || !seq || strlen(seq) != 16 || !record["sourceId"].is<const char*>()) {
    Serial.println("Incomplete SD temporary record; preserve and inspect /readings/temp.json.");
    return false;
  }
  char* end = nullptr;
  uint64_t sequence = strtoull(seq, &end, 16);
  if (!end || *end != '\0') return false;
  String path = recordPath(record["recordedAt"].isNull() ? 'u' : 'p', sequence);
  if (storage.exists(path) || !storage.rename(temporary, path)) {
    Serial.println("Cannot recover SD temporary record; new writes paused.");
    return false;
  }
  Serial.println("Recovered interrupted SD record.");
  return true;
}

void initStorage() {
  lastMountAttempt = millis();
  storage.end();
  if (!SPI.begin(SD_SCK_PIN, SD_MISO_PIN, SD_MOSI_PIN, SD_CS_PIN)) {
    sdReady = false;
    Serial.println("SD SPI initialization failed; readings cannot be stored.");
    return;
  }
  if (!storage.begin(SdSpiConfig(SD_CS_PIN, SHARED_SPI | USER_SPI_BEGIN, SD_SCK_MHZ(4), &SPI))) {
    sdReady = false;
    Serial.println("SD mount failed; readings cannot be stored.");
    storage.initErrorPrint(&Serial);
    return;
  }
  if ((!storage.exists("/readings") && !storage.mkdir("/readings")) || !recoverTempRecord()) {
    sdReady = false;
    Serial.println("SD storage initialization failed; readings cannot be stored.");
    return;
  }
  if (!preferences.begin("sdlog", false)) {
    sdReady = false;
    Serial.println("Cannot read SD record sequence from flash.");
    return;
  }
  nextSequence = preferences.getULong64("sequence", 0);
  preferences.end();
  uint64_t cardSequence;
  if (!highestStoredSequence(cardSequence)) {
    sdReady = false;
    Serial.println("Cannot inspect SD record sequences; new writes paused.");
    return;
  }
  if (cardSequence > nextSequence) nextSequence = cardSequence;
  sdReady = true;
  uint64_t sizeBytes = static_cast<uint64_t>(storage.card()->sectorCount()) * 512;
  Serial.printf("SD card ready: %llu MB, ", sizeBytes / (1024 * 1024));
  storage.printFatType(&Serial);
  Serial.println();
}

bool findOldestRecord(char state, String& path, unsigned long& count) {
  FsFile directory = storage.open("/readings");
  if (!directory || !directory.isDir()) {
    Serial.println("Cannot read SD recordings directory.");
    return false;
  }
  uint64_t oldest = UINT64_MAX;
  count = 0;
  path = "";
  FsFile entry;
  while (entry.openNext(&directory, O_RDONLY)) {
    char filename[256];
    if (!entry.getName(filename, sizeof(filename))) {
      Serial.println("Cannot read SD record name.");
      entry.close();
      directory.close();
      return false;
    }
    String name = filename;
    int slash = name.lastIndexOf('/');
    if (slash >= 0) name = name.substring(slash + 1);
    if (!entry.isDir() && name.length() == 22 && name.endsWith(".json") &&
        (name[0] == 'p' || name[0] == 'u' || name[0] == 's')) {
      String number = name.substring(1, 17);
      char* end = nullptr;
      uint64_t sequence = strtoull(number.c_str(), &end, 16);
      if (end && *end == '\0') {
        if (name[0] == 'p') ++count;
        if ((state == '*' || name[0] == state) && sequence < oldest) {
          oldest = sequence;
          path = "/readings/" + name;
        }
      }
    }
    entry.close();
    delay(1);
  }
  bool readError = directory.getError();
  bool closed = directory.close();
  if (readError || !closed) {
    Serial.println("Cannot finish reading SD recordings directory.");
    return false;
  }
  return true;
}

bool highestStoredSequence(uint64_t& highest) {
  FsFile directory = storage.open("/readings");
  if (!directory || !directory.isDir()) {
    Serial.println("Cannot open SD recordings directory for sequence recovery.");
    storage.errorPrint(&Serial);
    return false;
  }
  highest = 0;
  FsFile entry;
  while (entry.openNext(&directory, O_RDONLY)) {
    char filename[256];
    if (!entry.getName(filename, sizeof(filename))) {
      Serial.println("Cannot read SD record name.");
      entry.close();
      directory.close();
      return false;
    }
    String name = filename;
    int slash = name.lastIndexOf('/');
    if (slash >= 0) name = name.substring(slash + 1);
    if (!entry.isDir() && name.length() == 22 && name.endsWith(".json") &&
        (name[0] == 'p' || name[0] == 'u' || name[0] == 's')) {
      String number = name.substring(1, 17);
      char* end = nullptr;
      uint64_t sequence = strtoull(number.c_str(), &end, 16);
      if (end && *end == '\0' && sequence > highest) highest = sequence;
    }
    entry.close();
    delay(1);
  }
  bool readError = directory.getError();
  bool closed = directory.close();
  if (readError || !closed) {
    Serial.printf("SD sequence directory read/close failed (read error: %d, close: %d).\n", readError, closed);
    storage.errorPrint(&Serial);
    return false;
  }
  return true;
}

bool reserveSdSpace() {
  while (true) {
    int32_t freeClusters = storage.vol()->freeClusterCount();
    if (freeClusters < 0) {
      Serial.println("Cannot determine free SD space.");
      return false;
    }
    uint64_t freeBytes = static_cast<uint64_t>(freeClusters) * storage.vol()->bytesPerCluster();
    if (freeBytes >= 65536) return true;
    String oldest;
    unsigned long count;
    if (!findOldestRecord('*', oldest, count) || oldest.isEmpty()) {
      Serial.println("SD full and no HydroSense record can be removed.");
      return false;
    }
    Serial.printf("SD full: deleting oldest record %s, possibly unsent.\n", oldest.c_str());
    if (!storage.remove(oldest)) {
      Serial.println("Failed to delete oldest SD record.");
      return false;
    }
  }
}

bool thresholdViolated(int index, float value) {
  return (limits[index].hasMin && value < limits[index].min) ||
         (limits[index].hasMax && value > limits[index].max);
}

bool postReading(const String& body, bool liveSample) {
  WiFiClientSecure client;
  client.setCACert(API_ROOT_CA);
  HTTPClient http;
  if (!http.begin(client, liveSample ? LIVE_API_URL : HYDROSENSE_API_URL)) {
    Serial.println("Could not initialize reading API connection.");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Hardware-Api-Key", HARDWARE_API_KEY);
  int status = http.POST(body);
  if (status != 201) {
    Serial.printf("Reading upload failed: HTTP/client status %d\n", status);
    http.end();
    return false;
  }
  http.end();
  return true;
}

bool postStoredRecord(const String& path, bool historical, unsigned long pending) {
  FsFile file = storage.open(path, O_RDONLY);
  if (!file) {
    Serial.printf("Cannot open SD record %s\n", path.c_str());
    return false;
  }
  StaticJsonDocument<1024> record;
  DeserializationError error = deserializeJson(record, file);
  file.close();
  if (error || !record["deviceId"].is<const char*>() ||
      savedDeviceId != record["deviceId"].as<String>() || record["recordedAt"].isNull()) {
    Serial.printf("SD record invalid, untimed, or belongs to another device: %s\n", path.c_str());
    return false;
  }
  record.remove("sequence");
  record["historical"] = historical;
  record["pendingSyncCount"] = pending > 0 ? pending - 1 : 0;
  String body;
  serializeJson(record, body);
  if (!postReading(body, record["scheduled"].is<bool>())) return false;
  String sentPath = path;
  sentPath[10] = 's';
  if (!storage.rename(path, sentPath)) {
    Serial.println("Reading accepted but SD acknowledgement failed; it will be retried idempotently.");
    return false;
  }
  Serial.printf("Reading uploaded and retained on SD: %s\n", sentPath.c_str());
  return true;
}

void replayOne() {
  String oldest;
  unsigned long count;
  if (findOldestRecord('p', oldest, count) && !oldest.isEmpty()) {
    postStoredRecord(oldest, true, count);
  }
}

void sampleAndStore() {
  readDS18B20();
  readPH();
  readDO();
  if (!doValid || !tempValid || !isfinite(currentDO_mgL) || !isfinite(currentDO_sat) ||
      !isfinite(currentDO_temp) || !isfinite(currentPH)) {
    Serial.println("Invalid sensor reading; no record or alert generated.");
    return;
  }
  unsigned long now = millis();
  bool regular = lastRegular == 0 || now - lastRegular >= REGULAR_READING_INTERVAL_MS;
  char id[37], timestamp[21];
  uint32_t a = esp_random(), b = esp_random(), c = esp_random(), d = esp_random();
  snprintf(id, sizeof(id), "%08lx-%04lx-4%03lx-%04lx-%04lx%08lx",
    (unsigned long)a, (unsigned long)(b >> 16), (unsigned long)(b & 0x0fff),
    (unsigned long)((c >> 16 & 0x3fff) | 0x8000), (unsigned long)(c & 0xffff), (unsigned long)d);
  time_t observed = time(nullptr);
  bool timed = observed >= 1700000000;
  if (timed) {
    struct tm utc;
    gmtime_r(&observed, &utc);
    strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%SZ", &utc);
  }
  StaticJsonDocument<1024> record;
  record["sourceId"] = id;
  record["deviceId"] = savedDeviceId;
  if (timed) record["recordedAt"] = timestamp;
  else record["recordedAt"] = nullptr;
  record["temperature"] = currentTemp;
  record["ph"] = currentPH;
  record["doMgL"] = currentDO_mgL;
  record["doSaturation"] = currentDO_sat;
  record["doProbeTemperature"] = currentDO_temp;
  record["wifiRssi"] = WiFi.RSSI();
  record["powerSource"] = "grid";
  record["scheduled"] = regular;
  if (thresholdsReady) {
    JsonObject snapshot = record.createNestedObject("thresholds");
    const char* names[] = { "temperature", "do", "ph" };
    for (int i = 0; i < 3; ++i) {
      JsonObject limit = snapshot.createNestedObject(names[i]);
      if (limits[i].hasMin) limit["min"] = limits[i].min;
      else limit["min"] = nullptr;
      if (limits[i].hasMax) limit["max"] = limits[i].max;
      else limit["max"] = nullptr;
    }
  }
  if (WiFi.status() == WL_CONNECTED && timed) {
    record["historical"] = false;
    String body;
    serializeJson(record, body);
    if (postReading(body, true)) {
      if (regular) lastRegular = now;
      return;
    }
    record.remove("historical");
  }
  auto uploadWithoutStorage = [&]() {
    if (WiFi.status() != WL_CONNECTED || !timed) {
      Serial.println("Reading not saved or uploaded: SD unavailable, and Wi-Fi or time is unavailable.");
      return;
    }
    record.remove("sequence");
    record["historical"] = false;
    String body;
    serializeJson(record, body);
    if (postReading(body, true)) {
      if (regular) lastRegular = now;
      Serial.println("Live reading uploaded without SD storage.");
    } else {
      Serial.println("Reading was not stored; upload will be attempted again on a later sensor check.");
    }
  };
  if (!sdReady || !reserveSdSpace()) {
    Serial.println("SD storage unavailable; attempting a direct upload.");
    uploadWithoutStorage();
    return;
  }
  if (!preferences.begin("sdlog", false)) {
    Serial.println("Cannot open SD record sequence in flash.");
    uploadWithoutStorage();
    return;
  }
  uint64_t sequence = nextSequence + 1;
  size_t stored = preferences.putULong64("sequence", sequence);
  preferences.end();
  if (stored != sizeof(sequence)) {
    Serial.println("Could not persist SD record sequence.");
    uploadWithoutStorage();
    return;
  }
  nextSequence = sequence;
  if (storage.exists(recordPath('p', sequence)) || storage.exists(recordPath('s', sequence)) ||
      storage.exists(recordPath('u', sequence))) {
    Serial.println("SD record sequence collision.");
    uploadWithoutStorage();
    return;
  }
  char seq[17];
  snprintf(seq, sizeof(seq), "%016llx", sequence);
  record["sequence"] = seq;
  const char* temporary = "/readings/temp.json";
  if (storage.exists(temporary)) {
    Serial.println("SD temporary record requires recovery; new record not saved.");
    sdReady = false;
    uploadWithoutStorage();
    return;
  }
  FsFile file = storage.open(temporary, O_WRONLY | O_CREAT | O_EXCL);
  if (!file) {
    Serial.println("Cannot create SD record.");
    sdReady = false;
    uploadWithoutStorage();
    return;
  }
  size_t expected = measureJson(record);
  size_t written = serializeJson(record, file);
  bool synced = file.sync();
  bool writeError = file.getWriteError();
  bool closed = file.close();
  String path = recordPath(timed ? 'p' : 'u', sequence);
  if (written != expected || !synced || writeError || !closed || !storage.rename(temporary, path)) {
    Serial.println("SD write incomplete; new records paused for recovery.");
    sdReady = false;
    uploadWithoutStorage();
    return;
  }
  if (regular) lastRegular = now;
  Serial.printf("Saved %s reading to SD: %s\n", timed ? "timed" : "time unknown", path.c_str());
  if (thresholdsReady && timed &&
      WiFi.status() == WL_CONNECTED && time(nullptr) >= 1700000000) {
    String oldest;
    unsigned long count;
    if (findOldestRecord('p', oldest, count)) postStoredRecord(path, false, count);
  }
}

bool hardwareApiPost(const char* url, const String& body, String& response) {
  WiFiClientSecure client;
  client.setCACert(API_ROOT_CA);
  HTTPClient http;
  if (!http.begin(client, url)) {
    Serial.println("Could not initialize hardware API connection.");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Hardware-Api-Key", HARDWARE_API_KEY);
  int status = http.POST(body);
  if (status != 200) {
    Serial.printf("Hardware API request failed: HTTP/client status %d\n", status);
    http.end();
    return false;
  }
  response = http.getString();
  http.end();
  return true;
}
