import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Check, Printer as PrinterIcon, Wifi } from 'lucide-react-native';
import {
  pairedPrinters,
  PRINTER_PROTOCOLS,
  PRINTER_WIDTHS,
  type Printer,
  type PrinterProtocol,
  type PrinterWidthMm,
} from '../services/labelPrinter';

export function CollectorPrinter({ current, choose, close }: {
  current: Printer | null; choose: (device: Printer | null) => void; close: () => void;
}) {
  const [paired, setPaired] = useState<Printer[]>([]);
  const [protocol, setProtocol] = useState<PrinterProtocol>(current?.protocol ?? 'zpl');
  const [widthMm, setWidthMm] = useState<PrinterWidthMm>(current?.widthMm ?? 60);
  const [host, setHost] = useState(current?.connection === 'network' ? current.address : '');
  const [portText, setPortText] = useState(String(current?.port ?? 9100));
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  const selectedProtocol = PRINTER_PROTOCOLS.find((p) => p.id === protocol) ?? PRINTER_PROTOCOLS[0];

  async function loadPaired() {
    setLoading(true); setStatus('');
    try {
      const devices = await pairedPrinters();
      setPaired(devices);
      if (!devices.length) setStatus('Nenhum dispositivo pareado. Pareie a impressora nas configurações Bluetooth do coletor.');
    } catch (e) { setStatus((e as Error).message); }
    finally { setLoading(false); }
  }

  function selectBluetooth(device: Printer) {
    choose({
      name: device.name,
      address: device.address,
      connection: 'bluetooth',
      protocol,
      widthMm,
    });
  }

  function selectNetwork() {
    const cleanHost = host.trim();
    const port = Number(portText.trim() || '9100');
    if (!cleanHost) {
      setStatus('Informe o IP ou endereço de rede da impressora.');
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setStatus('Informe uma porta válida entre 1 e 65535 (padrão 9100).');
      return;
    }
    choose({
      name: `Rede ${cleanHost}:${port}`,
      address: cleanHost,
      connection: 'network',
      port,
      protocol,
      widthMm,
    });
  }

  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <View style={s.overlay}><View style={s.sheet}>
      <View style={s.row}><PrinterIcon color="#66baff" /><Text style={s.title}>Impressora da contagem</Text></View>
      <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <Text style={s.note}>Use o serviço do Android (Wi-Fi, USB ou plugin) ou envie direto via Bluetooth ou rede IP.</Text>
        <Pressable style={s.option} onPress={() => choose(null)}>
          <View style={{ flex: 1 }}>
            <Text style={s.text}>Serviço de impressão do Android</Text>
            <Text style={s.note}>Qualquer impressora instalada no sistema, Wi-Fi Direct, USB ou PDF</Text>
          </View>
          {!current && <Check color="#77d8ba" />}
        </Pressable>

        <Text style={s.section}>Linguagem (Bluetooth / Rede)</Text>
        <View style={s.chips}>
          {PRINTER_PROTOCOLS.map((item) => (
            <Pressable key={item.id} style={[s.chip, protocol === item.id && s.chipActive]} onPress={() => setProtocol(item.id)}>
              <Text style={[s.chipText, protocol === item.id && s.chipTextActive]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.note}>{selectedProtocol.hint}</Text>

        <Text style={s.section}>Largura da bobina</Text>
        <View style={s.chips}>
          {PRINTER_WIDTHS.map((mm) => (
            <Pressable key={mm} style={[s.chip, widthMm === mm && s.chipActive]} onPress={() => setWidthMm(mm)}>
              <Text style={[s.chipText, widthMm === mm && s.chipTextActive]}>{mm} mm</Text>
            </Pressable>
          ))}
        </View>

        {current && (current.connection ?? 'bluetooth') === 'bluetooth' && (
          <Pressable style={s.option} onPress={() => selectBluetooth(current)}>
            <View style={{ flex: 1 }}>
              <Text style={s.text}>Aplicar em {current.name}</Text>
              <Text style={s.note}>{protocol.toUpperCase()} · {widthMm} mm · {current.address}</Text>
            </View>
            <Check color="#77d8ba" />
          </Pressable>
        )}

        <Text style={s.section}>Bluetooth</Text>
        <Pressable disabled={loading} style={s.option} onPress={loadPaired}>
          <Text style={s.text}>{loading ? 'Buscando…' : 'Ver impressoras Bluetooth pareadas'}</Text>
        </Pressable>
        {paired.map((printer) => <Pressable key={printer.address} style={s.option} onPress={() => selectBluetooth(printer)}>
          <View style={{ flex: 1 }}><Text style={s.text}>{printer.name}</Text><Text style={s.note}>{printer.address}</Text></View>
          {current?.address === printer.address && (current.connection ?? 'bluetooth') === 'bluetooth' && <Check color="#77d8ba" />}
        </Pressable>)}

        <Text style={s.section}>Rede Wi-Fi / IP (TCP)</Text>
        <View style={s.row}>
          <TextInput
            style={[s.input, { flex: 2 }]}
            value={host}
            onChangeText={setHost}
            placeholder="IP (ex.: 192.168.1.50)"
            placeholderTextColor="#8ea0b5"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TextInput
            style={[s.input, { flex: 1 }]}
            value={portText}
            onChangeText={setPortText}
            placeholder="9100"
            placeholderTextColor="#8ea0b5"
            keyboardType="number-pad"
          />
        </View>
        <Pressable style={s.option} onPress={selectNetwork}>
          <Wifi size={17} color="#66baff" />
          <View style={{ flex: 1 }}><Text style={s.text}>Usar impressora de rede</Text><Text style={s.note}>{protocol.toUpperCase()} · {widthMm} mm</Text></View>
          {current?.connection === 'network' && <Check color="#77d8ba" />}
        </Pressable>

        {status ? <Text style={s.status}>{status}</Text> : null}
      </ScrollView>
      <Pressable style={s.option} onPress={close}><Text style={s.text}>Fechar</Text></Pressable>
    </View></View>
  </Modal>;
}
const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: '#0009', justifyContent: 'center', padding: 16 },
  sheet: { backgroundColor: '#182230', padding: 18, gap: 10, borderRadius: 16, maxHeight: '90%' },
  scroll: { gap: 8, paddingBottom: 4 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  title: { color: 'white', fontSize: 20, fontWeight: '700', flexShrink: 1 },
  section: { color: '#9ecbff', fontSize: 13, fontWeight: '700', marginTop: 6 },
  note: { color: '#bdcbda', fontSize: 13, lineHeight: 18 },
  status: { color: '#ffd4ca', fontSize: 13, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { minHeight: 36, paddingHorizontal: 11, borderRadius: 8, backgroundColor: '#263449', justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#374b66' },
  chipActive: { backgroundColor: '#244a6b', borderColor: '#66baff' },
  chipText: { color: '#d4deea', fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: '#ffffff' },
  input: { minHeight: 44, paddingHorizontal: 10, backgroundColor: '#101a27', borderColor: '#52657a', borderRadius: 8, borderWidth: 1, color: '#f4f7fb', fontSize: 15 },
  option: { minHeight: 46, padding: 10, borderRadius: 8, backgroundColor: '#263449', flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 2 },
  text: { color: '#edf4fa', fontSize: 15, fontWeight: '600', flexShrink: 1 },
});
