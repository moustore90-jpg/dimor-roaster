// Konfigurasi UUID BLE ESP32 (sesuaikan dengan firmware ESP32 Anda)
export const DIMOR_BLE = {
  serviceUuid: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  txCharUuid:  '6e400002-b5a3-f393-e0a9-e50e24dcca9e', // HP -> ESP32 (write)
  rxCharUuid:  '6e400003-b5a3-f393-e0a9-e50e24dcca9e', // ESP32 -> HP (notify)
  namePrefix:  'DIMOR'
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
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToText(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export class DimorBleClient {
  constructor(onTelemetry, onStatus) {
    this.onTelemetry = onTelemetry || (() => {});
    this.onStatus = onStatus || (() => {});
    this.deviceId = null;
    this.connected = false;
  }

  async init() {
    const ble = getBlePlugin();
    if (!ble) {
      this.onStatus('MODE SIMULASI (Plugin BLE tidak tersedia di browser)');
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
      return;
    }

    this.onStatus('Memindai ESP32...');
    let foundDevice = null;

    await ble.requestLEScan(
      { services: [], allowDuplicates: false },
      (res) => {
        const name = res.device?.name || res.localName || '';
        if (!foundDevice && name.toUpperCase().includes(DIMOR_BLE.namePrefix)) {
          foundDevice = res.device;
          if (onDiscovered) onDiscovered(res.device);
        }
      }
    );

    // Tunggu maksimal 6 detik untuk menemukan perangkat
    await new Promise((r) => setTimeout(r, 6000));
    await ble.stopLEScan();

    if (!foundDevice) {
      // Fallback ke picker bawaan Android BLE
      foundDevice = await ble.requestDevice({
        optionalServices: [DIMOR_BLE.serviceUuid]
      });
    }

    this.deviceId = foundDevice.deviceId;
    await ble.connect({
      deviceId: this.deviceId,
      onDisconnect: () => {
        this.connected = false;
        this.onStatus('Terputus dari ESP32');
      }
    });

    this.connected = true;
    this.onStatus(`Terhubung: ${foundDevice.name || this.deviceId}`);

    await ble.startNotifications({
      deviceId: this.deviceId,
      serviceUuid: DIMOR_BLE.serviceUuid,
      characteristicUuid: DIMOR_BLE.rxCharUuid
    });

    ble.addListener(`${this.deviceId}|${DIMOR_BLE.rxCharUuid}`.toLowerCase(), (ev) => {
      try {
        const raw = base64ToText(ev.value || '');
        const data = JSON.parse(raw);
        this.onTelemetry(data);
      } catch (_) {
        // Abaikan paket parsial/non-JSON
      }
    });
  }

  async sendCommand(payload) {
    const line = JSON.stringify(payload) + '\n';
    const ble = getBlePlugin();
    if (!ble || !this.deviceId || !this.connected) return false;

    await ble.write({
      deviceId: this.deviceId,
      serviceUuid: DIMOR_BLE.serviceUuid,
      characteristicUuid: DIMOR_BLE.txCharUuid,
      value: textToBase64(line)
    });
    return true;
  }

  async disconnect() {
    const ble = getBlePlugin();
    if (ble && this.deviceId) {
      await ble.disconnect({ deviceId: this.deviceId });
    }
    this.connected = false;
    this.onStatus('Terputus');
  }
}
