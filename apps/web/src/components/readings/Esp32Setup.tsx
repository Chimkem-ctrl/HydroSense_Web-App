import { Check, ChevronDown, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export function Esp32Setup({ deviceId }: { deviceId?: string }) {
  const [setupError, setSetupError] = useState('');
  const [open, setOpen] = useState(false);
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
    <h2 className="card-title esp32-setup-heading">
      <button type="button" className="esp32-setup-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        ESP32 Setup <ChevronDown size={20} aria-hidden="true" />
      </button>
    </h2>
    {open && (
      <div className="esp32-setup-content">
        <ol>
          <li><span>Connect to <strong>HydroSense-Setup-XXXX</strong> (password: <strong>hydrosense</strong>; if not visible, press RESET then hold BOOT for about 5 seconds).</span></li>
          <li><span>Open the setup page and enter the Wi-Fi network, Wi-Fi password, and Hardware ID.</span></li>
          <li><span>Reconnect to your usual network after the ESP32 restarts.</span></li>
        </ol>
        <div className="esp32-setup-panel">
          {deviceId && <>
            <span className="small muted">Hardware ID</span>
            <div className="esp32-hardware-row">
              <span className="esp32-hardware-chip" title={deviceId}><strong>{deviceId}</strong></span>
              <button type="button" className="button button-soft-action esp32-action" onClick={() => void copyId()} aria-label={feedback ?? 'Copy Hardware ID'}>
                {feedback === 'Copied!' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}{feedback ?? 'Copy'}
              </button>
            </div>
          </>}
          <button type="button" className="button button-primary button-soft-action esp32-action esp32-open" onClick={openSetup}>Open ESP32 Setup Page</button>
          {setupError && <p className="state-error" role="alert">{setupError}</p>}
          <p className="small muted">Setup uses an unencrypted local connection. Use it only in a trusted place.</p>
        </div>
      </div>
    )}
    <span className="sr-only" aria-live="polite">{feedback}</span>
  </section>;
}
