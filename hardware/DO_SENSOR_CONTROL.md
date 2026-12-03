# HydroSense DO Sensor Control Features

This document describes the new DO (Dissolved Oxygen) sensor control features added to the HydroSense ESP32-S3 firmware.

## Overview

Three key features have been implemented to enhance DO sensor management:

1. **On-demand DO polling** - Read the sensor without waiting for the automatic 15-second interval
2. **100% calibration** - Trigger 100% saturation calibration via MODBUS register 0x1010
3. **Salinity compensation** - Set salinity values via MODBUS register 0x1020

All features are accessible via HTTP endpoints on a command server running on port 8080.

---

## Hardware Configuration

The DO sensor (RS-LDO-N01) is configured with:
- **MODBUS Slave ID**: 1
- **Baud Rate**: 4800 baud 8N1
- **RX Pin (GPIO16)**: Connected to ESP32-S3 TX
- **TX Pin (GPIO11)**: Connected to ESP32-S3 RX

---

## Remote Commands (no IP address needed)

The device polls the cloud API every 5 seconds (`POST /v1/hardware/commands`) and runs any queued DO command, then reports the outcome (`POST /v1/hardware/commands/result`). Queue commands as a manager/admin with `Authorization: Bearer <token>`:

```
POST /v1/device-commands
{ "tankId": "<tank uuid>", "type": "do_calibrate_zero" | "do_calibrate_100" | "do_salinity", "value": 35 }

GET /v1/device-commands?tank_id=<tank uuid>   # status: pending -> sent -> done | failed | expired
```

`value` (0-65535 PPM) is required only for `do_salinity`. Commands not completed within 2 minutes expire, and only one open command per device is allowed. Apply migration `20261201000000_device_commands.sql` first. The local HTTP endpoints below still work as a same-network fallback.

## API Endpoints (local fallback)

The command server listens on **http://{ESP_IP}:8080** and provides the following endpoints:

### 1. Homepage (`GET /`)

Returns an HTML page with quick links to all DO control functions and the last reading.

**Example:**
```
GET http://192.168.1.100:8080/
```

**Response:**
```html
<html>
<body>
<h2>DO Sensor Control</h2>
<p><a href="/do/poll">Poll DO now</a></p>
<p><a href="/do/calibrate?type=zero">Calibrate Zero-Point (0x1010=0x0001)</a></p>
<p><a href="/do/calibrate?type=100">Calibrate 100% Saturation (0x1010=0x0002)</a></p>
<p><a href="/do/salinity?ppm=0">Set Salinity to 0 PPM (0x1020=0x0000)</a></p>
<p>Last DO reading: 7.84 mg/L (95.23% sat, 25.14°C)</p>
</body>
</html>
```

---

### 2. Poll DO Sensor (`GET /do/poll`)

Immediately reads the DO sensor and returns the current values.

**Example:**
```
GET http://192.168.1.100:8080/do/poll
```

**Response (Success - 200):**
```json
{
  "status": "ok",
  "doMgL": 7.84,
  "saturation": 95.23,
  "temperature": 25.14
}
```

**Response (Failure - 500):**
```json
{
  "status": "failed"
}
```

**Notes:**
- This command bypasses the 15-second sampling interval
- Useful for immediate sensor verification or troubleshooting
- Returns the same data as the automatic 15-second polling

---

### 3. Calibrate DO Sensor (`GET /do/calibrate?type={type}`)

Sends a calibration command to the sensor via MODBUS register 0x1010.

**Parameters:**
- `type` (required): Either `"zero"` or `"100"`
  - `zero`: Zero-point calibration (register value 0x0001)
  - `100`: 100% saturation calibration (register value 0x0002)

**Examples:**

#### Zero-Point Calibration:
```
GET http://192.168.1.100:8080/do/calibrate?type=zero
```

**Response (Success - 200):**
```json
{
  "status": "ok",
  "message": "Zero-point calibration initiated"
}
```

#### 100% Saturation Calibration:
```
GET http://192.168.1.100:8080/do/calibrate?type=100
```

**Response (Success - 200):**
```json
{
  "status": "ok",
  "message": "100% saturation calibration initiated"
}
```

**Error Response (400 - Invalid Type):**
```json
{
  "status": "error",
  "message": "Invalid type parameter (use 'zero' or '100')"
}
```

**Error Response (500 - Modbus Failure):**
```json
{
  "status": "error",
  "message": "Calibration command failed"
}
```

**Calibration Procedure:**

1. **Zero-Point (0x0001):**
   - Place the sensor in a zero-oxygen solution (e.g., nitrogen-purged water)
   - Send the calibration command
   - Wait 30-60 seconds for calibration to complete
   - The sensor will adjust its reading to 0 mg/L

2. **100% Saturation (0x0002):**
   - Place the sensor in saturated water (e.g., water exposed to air)
   - Send the calibration command
   - Wait 30-60 seconds for calibration to complete
   - The sensor will adjust its reading to 100% saturation

**Serial Output Example:**
```
Starting DO 100% saturation calibration (register 0x1010 = 0x0002)...
Modbus write to 0x1010: 0x0002 (success)
100% saturation calibration command sent. Wait 30-60 seconds for completion.
```

---

### 4. Set Salinity (`GET /do/salinity?ppm={value}`)

Sets the water salinity compensation value via MODBUS register 0x1020.

**Parameters:**
- `ppm` (required): Salinity value in PPM (0-65535)
  - 0 = fresh water (default)
  - 10-40 = typical seawater range
  - Up to 65535 = maximum salt concentration

**Examples:**

#### Fresh Water (0 PPM):
```
GET http://192.168.1.100:8080/do/salinity?ppm=0
```

#### Seawater (35 PPM):
```
GET http://192.168.1.100:8080/do/salinity?ppm=35
```

**Response (Success - 200):**
```json
{
  "status": "ok",
  "message": "Salinity set to 35 PPM"
}
```

**Error Response (400 - Missing Parameter):**
```json
{
  "status": "error",
  "message": "Missing ppm parameter"
}
```

**Error Response (400 - Out of Range):**
```json
{
  "status": "error",
  "message": "PPM must be 0-65535"
}
```

**Error Response (500 - Modbus Failure):**
```json
{
  "status": "error",
  "message": "Salinity command failed"
}
```

**Serial Output Example:**
```
Setting salinity to 35 PPM (register 0x1020)...
Modbus write to 0x1020: 0x0023 (success)
Salinity set to 35 PPM.
```

**Salinity Compensation Details:**

The DO sensor compensates dissolved oxygen readings based on water salinity. Higher salinity reduces dissolved oxygen capacity.

| Salinity (PPM) | Use Case |
|---|---|
| 0 | Fresh water, rivers, lakes |
| 10-15 | Brackish water (estuaries) |
| 30-40 | Seawater (oceans) |
| >40 | Hypersaline environments |

---

## Implementation Details

### New Functions

#### `bool writeModbusReg16(uint16_t address, uint16_t value)`
Writes a single 16-bit register via MODBUS.
- **address**: MODBUS register address (e.g., 0x1010)
- **value**: 16-bit value to write
- **Returns**: true on success, false on failure

#### `bool writeModbusReg32(uint16_t address, uint32_t value)`
Writes two consecutive 16-bit registers (32-bit value) via MODBUS.
- **address**: Starting MODBUS register address
- **value**: 32-bit value to write (high 16 bits then low 16 bits)
- **Returns**: true on success, false on failure

#### `bool calibrateDOZero()`
Initiates zero-point calibration.
- **Returns**: true if command sent successfully, false otherwise

#### `bool calibrateDO100()`
Initiates 100% saturation calibration.
- **Returns**: true if command sent successfully, false otherwise

#### `bool setSalinity(uint16_t salinityPPM)`
Sets salinity compensation.
- **salinityPPM**: Salinity value (0-65535 PPM)
- **Returns**: true if command sent successfully, false otherwise

### HTTP Handlers

#### `void handleDOCmdRoot()`
Serves the HTML control panel homepage.

#### `void handleDOCmdPoll()`
Reads the DO sensor on-demand and returns JSON.

#### `void handleDOCmdCalibrate()`
Processes calibration requests with type validation.

#### `void handleDOCmdSalinity()`
Processes salinity setting requests with range validation.

#### `void initializeCommandServer()`
Initializes the command server with all endpoints. Called automatically when WiFi connects.

---

## Serial Monitor Output

All command server operations produce debug output on the Serial Monitor:

```
Command server started on port 8080
Starting DO 100% saturation calibration (register 0x1010 = 0x0002)...
Modbus write to 0x1010: 0x0002 (success)
100% saturation calibration command sent. Wait 30-60 seconds for completion.
```

---

## Automatic Sampling

The firmware continues to sample every 15 seconds in addition to on-demand polling. Scheduled readings are marked for logging every 30 minutes:

```cpp
if (firstSample || now - lastSample >= SAMPLE_INTERVAL_MS) {
  firstSample = false;
  lastSample = now;
  sampleAndStore();
}
```

The on-demand polling is **independent** of the sampling interval and can be called at any time.

---

## Example Usage

### Using curl

```bash
# Poll DO now
curl http://192.168.1.100:8080/do/poll

# Calibrate 100%
curl "http://192.168.1.100:8080/do/calibrate?type=100"

# Set salinity to 35 PPM
curl "http://192.168.1.100:8080/do/salinity?ppm=35"
```

### Using Python

```python
import requests

base_url = "http://192.168.1.100:8080"

# Poll DO
response = requests.get(f"{base_url}/do/poll")
print(response.json())

# Calibrate
response = requests.get(f"{base_url}/do/calibrate?type=100")
print(response.json())

# Set salinity
response = requests.get(f"{base_url}/do/salinity?ppm=35")
print(response.json())
```

### Using JavaScript/Fetch

```javascript
const baseUrl = "http://192.168.1.100:8080";

// Poll DO
fetch(`${baseUrl}/do/poll`)
  .then(r => r.json())
  .then(data => console.log(data));

// Calibrate
fetch(`${baseUrl}/do/calibrate?type=100`)
  .then(r => r.json())
  .then(data => console.log(data));

// Set salinity
fetch(`${baseUrl}/do/salinity?ppm=35`)
  .then(r => r.json())
  .then(data => console.log(data));
```

---

## Troubleshooting

### "Command server not responding"
- Verify WiFi is connected: check the Serial Monitor for "Wi-Fi connected"
- Verify the command server initialized: look for "Command server started on port 8080"
- Ensure the firewall allows port 8080

### "Modbus write failed"
- Check the DO sensor wiring (GPIO16 RX, GPIO11 TX)
- Verify the DO sensor is powered
- Check for RS485 termination issues
- Monitor serial output for specific error codes

### Calibration not working
- Ensure the sensor is properly placed in the calibration solution
- Wait at least 30-60 seconds after sending the command
- Check the serial monitor for detailed error messages
- Perform a manual calibration through the sensor's native interface if needed

### Salinity changes not affecting readings
- Salinity compensation works automatically for future readings
- Restart the sensor or wait for the next automatic sample
- Verify the value was written (check serial output for "success")

---

## Related Documentation

- **RS-LDO-N01 Manual**: See sensor manual for detailed MODBUS register specifications
- **Calibration Standards**: Follow manufacturer guidelines for calibration procedures
- **MODBUS Protocol**: Standard MODBUS over RS485 implementation

---

## Safety Notes

⚠️ **Calibration Precautions:**
- Always use proper calibration solutions (zero-oxygen and saturated water)
- Ensure the sensor is securely held in position during calibration
- Do not submerge the sensor connector in water
- Allow adequate time for calibration completion (30-60 seconds)
- Rinse the sensor with distilled water between calibrations

⚠️ **Network Security:**
- The command server listens on port 8080 on all network interfaces
- In production, consider restricting access via firewall rules
- Do not expose this interface to untrusted networks without additional authentication
- Consider adding API key validation if used in public deployments

---

## Version History

- **v1.0** (Initial Release)
  - On-demand DO polling via `/do/poll`
  - 100% calibration control via `/do/calibrate?type=100`
  - Zero-point calibration control via `/do/calibrate?type=zero`
  - Salinity compensation via `/do/salinity?ppm={value}`
  - HTML control panel at `/`
  - JSON API responses for all endpoints

---

## Support

For issues or feature requests related to these DO control functions, please refer to the main firmware documentation or contact the HydroSense support team.
