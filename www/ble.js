// Konfigurasi UUID BLE ESP32 (sesuaikan dengan firmware ESP32 Anda)
const DIMOR_BLE = {
  serviceUuid: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  txCharUuid: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', // HP -> ESP32 (Write)
  rxCharUuid: '6e400003-b5a3-f393-e0a9-e50e24dcca9e', // ESP32 -> HP (Notify)
  namePrefix: 'DIMOR'
};

function getBlePlugin() {
  const cap = window.Capacitor;
  if (cap && cap.Plugins && cap.Plugins.BluetoothLe) {
    return cap.Plugins.BluetoothLe;
  }
  return null;
}

function textToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToText(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

class DimorBleClient {
  constructor(onTelemetry, onStatus) {
    this.onTelemetry = onTelemetry || (() => {});
    this.onStatus = onStatus || (() => {});
    this.deviceId = null;
    this.connected = false;
  }

  async init() {
    const ble = getBlePlugin();
    if (!ble) {
      this.onStatus('MODE SIMULASI (Plugin BLE tidak tersedia)');
      return false;
    }
    await ble.initialize({ androidNeverForLocation: true });
    this.onStatus('BLE siap');
    return true;
  }

  async connect(onDiscovered) {
    const ble = getBlePlugin();
    if (!ble) {
      this.connected = true;
      this.onStatus('TERHUBUNG (Simulasi)');
      this.onTelemetry({ bt: 185.0, et: 202.4 });
      return true;
    }

    this.onStatus('Memindai ESP32...');
    let foundDevice = null;

    await ble.requestLEScan(
      { services: [], allowDuplicates: false },
      (res) => {
        const name = (res.device && res.device.name) || res.localName || '';
        if (!foundDevice && name.toUpperCase().includes(DIMOR_BLE.namePrefix)) {
          foundDevice = res.device;
          if (onDiscovered) onDiscovered(res.device);
        }
      }
    );

    await new Promise((r) => setTimeout(r, 5000));
    try {
      await ble.stopLEScan();
    } catch (_) {}

    if (!foundDevice) {
      foundDevice = await ble.requestDevice({
        optionalServices: [DIMOR_BLE.serviceUuid]
      });
    }

    this.deviceId = foundDevice.deviceId;
    await ble.connect({
      deviceId: this.deviceId,
      onDisconnect: () => this.onDisconnect()
    });

    await ble.startNotifications(
      {
        deviceId: this.deviceId,
        service: DIMOR_BLE.serviceUuid,
        characteristic: DIMOR_BLE.rxCharUuid
      },
      (result) => {
        if (!result || !result.value) return;
        const raw = base64ToText(result.value).trim();
        try {
          const data = JSON.parse(raw);
          this.onTelemetry(data);
        } catch (_) {
          this.onStatus('RX: ' + raw);
        }
      }
    );

    this.connected = true;
    this.onStatus('Terhubung (' + (foundDevice.name || this.deviceId) + ')');
    return true;
  }

  onDisconnect() {
    this.connected = false;
    this.onStatus('Terputus');
  }

  async sendCommand(cmd) {
    const ble = getBlePlugin();
    if (!ble || !this.deviceId || !this.connected) {
      return false;
    }
    await ble.write({
      deviceId: this.deviceId,
      service: DIMOR_BLE.serviceUuid,
      characteristic: DIMOR_BLE.txCharUuid,
      value: textToBase64(String(cmd) + '\n')
    });
    return true;
  }

  async disconnect() {
    const ble = getBlePlugin();
    if (ble && this.deviceId) {
      try {
        await ble.disconnect({ deviceId: this.deviceId });
      } catch (_) {}
    }
    this.onDisconnect();
  }
}

let __dimorClient = null;

window.DimorBLE = {
  async connect(onTelemetry) {
    if (!__dimorClient) {
      __dimorClient = new DimorBleClient(
        (payload) => {
          if (typeof onTelemetry === 'function') onTelemetry(payload);
        },
        (statusText) => {
          const el = document.getElementById('bleStatus');
          const logBox = document.getElementById('logBox');
          if (el) {
            el.textContent = 'BLE: ' + statusText;
            if (statusText.toLowerCase().includes('terhubung')) {
              el.classList.add('ok');
            } else {
              el.classList.remove('ok');
            }
          }
          if (logBox) {
            logBox.textContent = '[BLE] ' + statusText + '\n' + logBox.textContent;
          }
        }
      );
      await __dimorClient.init();
    }
    return await __dimorClient.connect();
  },
  async sendCommand(cmd) {
    if (!__dimorClient || typeof __dimorClient.sendCommand !== 'function') {
      throw new Error('BLE belum terhubung.');
    }
    return await __dimorClient.sendCommand(cmd);
  },
  async disconnect() {
    if (__dimorClient) {
      await __dimorClient.disconnect();
    }
  }
};
