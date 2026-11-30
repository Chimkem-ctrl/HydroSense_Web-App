# HydroSense hardware connection

The ESP32-S3 sketch sends sensor readings to the Supabase Edge API.

## Hardware startup guide

### Requirements

- ESP32-S3 development board with 8 MB PSRAM and USB data support
- Arduino IDE 2.x or a compatible Arduino-compatible IDE
- USB data cable
- ESP32 board package installed with an ESP32-S3 board definition
- USB CDC serial support for the selected ESP32-S3 board configuration

### Arduino IDE setup

1. Install the ESP32 board package from Espressif Systems in the Board Manager.
2. Select the installed ESP32-S3 board and COM port.
3. Configure 8 MB PSRAM if the board exposes an PSRAM option.
4. Install the libraries listed below.
5. Set the USB CDC/JTAG setting required by the board, typically to enable USB CDC on boot.
6. Open `HydroSenseESP32S3/HydroSenseESP32S3.ino`.

### Required libraries

- OneWire
- DallasTemperature
- ModbusMaster
- ArduinoJson
- SdFat 2.3.0 by Bill Greiman (install through the Arduino Library Manager)
- SPI (included with the ESP32 Arduino board package)

### SD card and offline readings

The SPI SD module uses CS GPIO 10, SCK GPIO 12, MISO GPIO 13 and MOSI GPIO 14.
GPIO 11 remains the DO UART TX. Verify that all four SD pins are exposed and
not reserved for flash, PSRAM, or another peripheral on the exact ESP32-S3
module. FAT16, FAT32 and exFAT cards are supported, including 128 GB cards.
The firmware never formats the card; back it up before changing its filesystem.
Check the SD module's supply and logic voltage requirements; do not assume
every module is 5 V compatible. Switch power off before changing connections.
After installing SdFat, compile and upload the sketch to the ESP32; a successful
mount prints the card size and filesystem in Serial Monitor. Mount errors print
SdFat diagnostics for card communication or filesystem problems. SD mount
retries reinitialize SPI on the configured pins rather than the ESP32-S3 default
MOSI GPIO 11, which is reserved for the DO sensor.

The firmware attempts to transmit valid sensor checks every 15 seconds. The
backend broadcasts current samples without storing ordinary intermediate
samples, saves scheduled readings approximately every 15 minutes, and stores
each threshold violation immediately. A new alert or severity escalation queues
notifications. Thresholds are fetched from the backend and cached in flash;
they can be up to five minutes old during normal operation and remain stale
throughout an outage. Buffered samples without a valid cached threshold
snapshot cannot be evaluated on replay and remain pending.

If SD storage is unavailable or a write fails, a valid regular or alert reading
is sent directly to Supabase when Wi-Fi and the clock are available. No SD
backup exists for that reading, and a failed upload cannot be replayed; the
firmware attempts another sensor check later. Look for `Live reading uploaded
without SD storage.` in Serial Monitor.

Independently of sensor readings and SD storage, the ESP32 sends an authenticated
heartbeat approximately every minute when Wi-Fi and its clock are available.
The dashboard reports the selected device online after a successful heartbeat;
the backend marks it offline after 15 minutes without a report. A heartbeat
does not mean sensors or SD storage are working. Apply the heartbeat defaults
migration and deploy the API before uploading the updated firmware. Check
Serial Monitor for `Device heartbeat accepted.` or hardware API errors.
Heartbeats also report Wi-Fi signal and, when SD storage is accessible, the
number of timestamped records awaiting synchronization. With no accessible SD
card the pending count is unknown, not zero.

If Wi-Fi is unavailable at startup, a provisioned device keeps recording and
reconnects instead of entering the setup hotspot. An external backup supply
must power the ESP32, sensors, and SD module during an electrical outage.
Once online, timestamped records are replayed as historical data. Violations
are recorded as delayed alerts; the web inbox and eligible Android push
notifications identify them as delayed. Current samples are sent separately. Each reading has an ID so
retrying an accepted upload does not insert it twice. Records stay on the card
after upload.

The device has no battery-backed clock. Until NTP synchronizes after boot,
readings are stored with an unknown time and are not uploaded or automatically
assigned a time later. Files under `/readings` use `p` for pending timestamped
records, `s` for uploaded records and `u` for unknown-time records. When space
runs low, the oldest HydroSense records, including unsent or unknown-time
records, are deleted with a Serial Monitor warning. Save the card's data
elsewhere if it must be retained. Invalid readings are not recorded or sent.

Card mount, write, and recovery errors are printed on Serial Monitor; if
storage is unavailable, readings cannot be buffered. An incomplete
`/readings/temp.json` is preserved for inspection and pauses new writes until
the card is repaired. An SD card cannot guarantee integrity during sudden
power loss; use a stable backup supply and test your module.

Apply the live-monitoring migration and deploy the API before uploading this
firmware. Configure Supabase private Realtime and the web and mobile clients.
Test an offline period, reconnect, inspect pending and uploaded files, and verify
timestamps and alerts in HydroSense. Sensor checks and delivery may be delayed
by network operations; offline alerts cannot be delivered until reconnection.

### Android push alerts

The sketch no longer uses a SIM900 or sends SMS. Power off before disconnecting
the modem. The backend queues Android push alerts for registered devices of
approved, active users. See the mobile README for the required Expo, Firebase,
backend and scheduler configuration. Applying the push migration stops queuing
SMS and cancels pending SMS; an SMS already claimed by older firmware may still
be sent.

The device must have Wi-Fi and synchronize its clock via NTP for HTTPS
certificate verification. The configured API certificate root expires in
January 2028 and must be updated if the API's certificate chain changes.

### First startup and provisioning

1. Confirm the firmware's `HYDROSENSE_API_URL` and replace the `HARDWARE_API_KEY` placeholder locally with the deployed backend key. Do not commit the key.
2. Upload the sketch. If the serial port disconnects, close Serial Monitor, reconnect the board, press BOOT plus RESET as needed, and upload again.
3. Open Serial Monitor at 115200 baud after the upload.
4. If no Wi-Fi or device ID is stored, the board starts a hotspot named `HydroSense-Setup-XXXX`.
5. Connect to that hotspot using password `hydrosense`.
6. Open `http://192.168.4.1`, enter the Wi-Fi network, Wi-Fi password, and registered tank device ID, then submit.
7. The ESP32 saves the values, connects to Wi-Fi, and sends readings to Supabase.

ESP32 Setup is available at the bottom of My Profile in the web and mobile apps
for managers and admins. Both open the ESP32's setup page in a browser. The setup connection is unencrypted;
enter credentials only in a trusted environment, then reconnect the phone or
computer to its usual network.

The device ID must exactly match the tank's `device_id` in HydroSense. Example values are `HS-001`, `HS-002`, and `HS-003`.

After provisioning, Serial Monitor prints water temperature, pH and sensor
estimated voltage and ADC average, dissolved oxygen, DO saturation, and DO probe temperature. A
disconnected DS18B20 is also reported. Analog pH output alone does not confirm
that its probe is connected or calibrated.

The sketch no longer polls the EC sensor or uploads EC, salinity, and TDS.
The DO RS-485 adapter uses GPIO 16 for RX and GPIO 11 for TX, at 4800 baud,
8N1, and slave address 1. Connect the adapter's receive output (RO) to GPIO 16
and its transmit input (DI) to GPIO 11, and follow the adapter's power, ground,
voltage, and direction-control requirements.

On a DO Modbus failure, Serial Monitor prints the hexadecimal error and the
bytes read after the request, if any. ModbusMaster may stop reading early on an
invalid response, so this is not necessarily a complete frame. `0xE0` means an
unexpected slave address, `0xE1` an unexpected function, and `0xE2` a timeout.
These diagnostics cannot by themselves distinguish a wiring, adapter, sensor,
or configuration fault. Modbus waits yield to other tasks so a missing response
does not monopolize the CPU. If timeouts persist, check probe and adapter power,
RS-485 connections, common ground and the adapter's direction control.

The API currently requires a numeric DO value. If the DO read fails or is
non-finite, the sketch skips the reading to avoid false alerts; it also skips
readings when the temperature sensor is disconnected or a pH value is
non-finite.

## Firmware configuration

Set these values in `HydroSenseESP32S3/HydroSenseESP32S3.ino`:

- `HARDWARE_API_KEY`

The tank `device_id` is provisioned on the ESP32 setup page rather than compiled
into the firmware.

## Wi-Fi setup

On first boot without saved credentials or a device ID, or when setup is
forced with the BOOT button, the ESP32 creates:

- Network: `HydroSense-Setup-XXXX`
- Password: `hydrosense`

Connect to that hotspot from a phone or computer, then open `http://192.168.4.1`.
Enter the local Wi-Fi network name and password. The ESP32 stores them in flash and
restarts automatically. Wi-Fi can be changed later from the same setup hotspot:

1. Press and release RESET, then immediately hold BOOT for about five seconds. Do not hold BOOT during reset, as this can enter flashing mode.
2. Connect to `HydroSense-Setup-XXXX`.
3. Open `http://192.168.4.1`.

Wi-Fi credentials are stored locally on the ESP32 and are not sent to the web
application or cloud database.

Enter the tank's `device_id` in the provisioning page. It must exactly match the
value registered in Tank Overview and is stored in ESP32 flash. Example values are
`HS-001`, `HS-002`, and `HS-003`.

## Supabase configuration

Set the `HARDWARE_INGEST_API_KEY` secret on the hosted API. Use a unique random
value and place the same value in the ESP32 sketch:

```powershell
npx supabase secrets set HARDWARE_INGEST_API_KEY="<random-secret>" --project-ref iafooterjwbihuzwakoc --workdir backend/supabase
```

The ingestion endpoint is:

```text
POST https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api/v1/ingest/readings
```

It requires the header `X-Hardware-Api-Key`.

## Saved sensor calculation reference

- DS18B20: `temperature C = raw 16-bit register / 16.0`.
- PH4502C ADC averaging: `ADC average = raw sum / sample count`.
- PH4502C voltage: `voltage = (ADC average / 4095.0) * 3.3`.
- PH4502C pH: `pH = (-5.689 * voltage) + 21.08`.
- RS-LDO-N01 float values use two 16-bit registers:
  - Saturation registers `0x0000` and `0x0001`, then `value * 100.0` for percent.
  - Concentration registers `0x0002` and `0x0003`, in mg/L.
  - Probe temperature registers `0x0004` and `0x0005`, in C.
