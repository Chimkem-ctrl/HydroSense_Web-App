import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export function Esp32Setup({ deviceId }: { deviceId?: string }) {
  const [setupError, setSetupError] = useState('');
  const [copyResult, setCopyResult] = useState<{ deviceId: string; message: 'Copied!' | 'Copy Failed' } | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyRequest = useRef(0);

  useEffect(() => {
    setCopyResult(null);
    return () => {
      copyRequest.current += 1;
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    };
  }, [deviceId]);

  const openSetup = () => {
    setSetupError('');
    try {
      const page = window.open('http://192.168.4.1', '_blank');
      if (page) {
        page.opener = null;
        return;
      }
    } catch {
      // The browser may block opening the local setup page.
    }
    setSetupError('Could not open the setup page. Connect to the ESP32 hotspot and open http://192.168.4.1 in a browser.');
  };

  const copyId = async () => {
    if (!deviceId) return;
    const request = ++copyRequest.current;
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    let message: 'Copied!' | 'Copy Failed';
    try {
      await navigator.clipboard.writeText(deviceId);
      message = 'Copied!';
    } catch {
      message = 'Copy Failed';
    }
    if (request !== copyRequest.current) return;
    setCopyResult({ deviceId, message });
    copyTimer.current = setTimeout(() => setCopyResult(null), 1_800);
  };

  const feedback = copyResult && copyResult.deviceId === deviceId ? copyResult.message : null;

  return <section id="esp32-setup" className="card glass esp32-setup" aria-label="ESP32 Setup">
    <h2 className="card-title esp32-setup-heading">ESP32 Setup</h2>
    <div className="esp32-setup-content">
      <ol>
        <li><div className="esp32-step-copy"><span>Connect to <strong>HydroSense-Setup-XXXX</strong> (password: <strong>hydrosense</strong>; if not visible, press RESET then hold BOOT for about 5 seconds).</span></div></li>
        <li><div className="esp32-step-copy">
          <span>Open the setup page and enter the Wi-Fi network, Wi-Fi password, and Hardware ID.</span>
          {deviceId && <div className="esp32-hardware-row">
            <span className="small esp32-hardware-id">Hardware ID: <strong title={deviceId}>{deviceId}</strong></span>
            <button type="button" className="button button-soft-action esp32-action esp32-copy" onClick={() => void copyId()} aria-label="Copy Hardware ID">
              <Copy size={14} aria-hidden="true" />
            </button>
            <span className="esp32-copy-feedback" aria-live="polite">
              {feedback === 'Copied!' && <Check size={14} aria-hidden="true" />}{feedback}
            </span>
          </div>}
        </div></li>
        <li><div className="esp32-step-copy">
          <span>Reconnect to your usual network after the ESP32 restarts.</span>
          <div className="esp32-setup-actions">
            <button type="button" className="button button-primary button-soft-action esp32-action esp32-open" onClick={openSetup}>Open ESP32 Setup Page</button>
            {setupError && <p className="state-error" role="alert">{setupError}</p>}
            <p className="small muted">Setup uses an unencrypted local connection. Use it only in a trusted place.</p>
          </div>
        </div></li>
      </ol>
    </div>
  </section>;
}
