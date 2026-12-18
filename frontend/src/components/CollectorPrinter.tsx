import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Bluetooth, Check, Printer as PrinterIcon, Wifi } from 'lucide-react-native';
import {
  createZq630Printer,
  DEFAULT_ZQ630_LAYOUT,
  diagnosePrinter,
  pairedPrinters,
  PRINTER_PROTOCOLS,
  PRINTER_WIDTHS,
  printReceiptMessage,
  printTestLabel,
  normalizeZq630Layout,
  ZQ630_PRESETS,
  ZQ630_PROFILE,
  type LabelRotation,
  type Printer,
  type PrinterProtocol,
  type PrinterWidthMm,
  type ZebraLabelLayout,
  type ZebraProtocol,
} from '../services/labelPrinter';
import { ZebraLabelPreview } from './ZebraLabelPreview';

type Mode = 'zq630' | 'compatible';
type Preset = '60x90' | '90x60' | 'custom';
type LayoutField = Exclude<keyof ZebraLabelLayout, 'rotation' | 'dpi'>;
type LayoutFields = Record<LayoutField, string>;

const layoutFields = (layout: ZebraLabelLayout): LayoutFields => ({
  widthMm: String(layout.widthMm),
  feedLengthMm: String(layout.feedLengthMm),
  marginLeftMm: String(layout.marginLeftMm),
  marginRightMm: String(layout.marginRightMm),
  marginTopMm: String(layout.marginTopMm),
  marginBottomMm: String(layout.marginBottomMm),
  offsetXmm: String(layout.offsetXmm),
  offsetYmm: String(layout.offsetYmm),
});

function numberPt(value: string, label: string): number {
  const parsed = Number(value.trim().replace(',', '.'));
  if (!Number.isFinite(parsed)) throw new Error(`Informe ${label} em milímetros.`);
  return parsed;
}

export function CollectorPrinter({ current, choose, close }: {
  current: Printer | null; choose: (device: Printer | null) => void; close: () => void;
}) {
  const currentZebra = current?.profile === ZQ630_PROFILE ? current : null;
  const initialLayout = normalizeZq630Layout(currentZebra?.label ?? DEFAULT_ZQ630_LAYOUT);
  const [mode, setMode] = useState<Mode>(currentZebra ? 'zq630' : 'compatible');
  const [paired, setPaired] = useState<Printer[]>([]);
  const [selectedAddress, setSelectedAddress] = useState(currentZebra?.address ?? '');
  const [zebraProtocol, setZebraProtocol] = useState<ZebraProtocol>(currentZebra?.protocol === 'zpl' ? 'zpl' : 'cpcl');
  const [preset, setPreset] = useState<Preset>(
    initialLayout.widthMm === 90 && initialLayout.feedLengthMm === 60 ? '90x60' :
      initialLayout.widthMm === 60 && initialLayout.feedLengthMm === 90 ? '60x90' : 'custom',
  );
  const [rotation, setRotation] = useState<LabelRotation>(initialLayout.rotation);
  const [fields, setFields] = useState<LayoutFields>(layoutFields(initialLayout));
  const [protocol, setProtocol] = useState<PrinterProtocol>(current?.protocol ?? 'zpl');
  const [widthMm, setWidthMm] = useState<PrinterWidthMm>(current?.widthMm ?? 60);
  const [host, setHost] = useState(current?.connection === 'network' ? current.address : '');
  const [portText, setPortText] = useState(String(current?.port ?? 9100));
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  const selectedProtocol = PRINTER_PROTOCOLS.find((p) => p.id === protocol) ?? PRINTER_PROTOCOLS[0];
  const selectedDevice = paired.find((p) => p.address === selectedAddress)
    ?? (currentZebra?.address === selectedAddress ? currentZebra : null);
  const previewLayout = useMemo(() => {
    try { return buildLayout(); }
    catch { return initialLayout; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields, rotation]);

  function setField(name: LayoutField, value: string) {
    setFields((old) => ({ ...old, [name]: value }));
    setPreset('custom');
  }

  function buildLayout(): ZebraLabelLayout {
    return normalizeZq630Layout({
      widthMm: numberPt(fields.widthMm, 'a largura na saída'),
      feedLengthMm: numberPt(fields.feedLengthMm, 'o comprimento no avanço'),
      rotation,
      marginLeftMm: numberPt(fields.marginLeftMm, 'a margem esquerda'),
      marginRightMm: numberPt(fields.marginRightMm, 'a margem direita'),
      marginTopMm: numberPt(fields.marginTopMm, 'a margem superior'),
      marginBottomMm: numberPt(fields.marginBottomMm, 'a margem inferior'),
      offsetXmm: numberPt(fields.offsetXmm, 'o ajuste horizontal'),
      offsetYmm: numberPt(fields.offsetYmm, 'o ajuste vertical'),
    });
  }

  function applyPreset(next: Exclude<Preset, 'custom'>) {
    const values = ZQ630_PRESETS[next];
    const layout = normalizeZq630Layout({ ...previewLayout, ...values });
    setFields(layoutFields(layout));
    setRotation(values.rotation);
    setPreset(next);
    setStatus('');
  }

  function zebraDraft(): Printer {
    if (!selectedDevice) throw new Error('Selecione a Zebra ZQ630 já pareada com o coletor.');
    return createZq630Printer(selectedDevice, zebraProtocol, buildLayout());
  }

  async function loadPaired() {
    setLoading(true); setStatus('');
    try {
      const devices = await pairedPrinters();
      setPaired(devices);
      if (!selectedAddress && devices.length === 1) setSelectedAddress(devices[0].address);
      if (!devices.length) setStatus('Nenhum dispositivo pareado. Faça o pareamento nas configurações Bluetooth do coletor.');
    } catch (e) { setStatus((e as Error).message); }
    finally { setLoading(false); }
  }

  async function runTest() {
    if (loading) return;
    setLoading(true); setStatus('');
    try {
      const printer = zebraDraft();
      const receipt = await printTestLabel(printer);
      setStatus(printReceiptMessage(receipt, printer));
    } catch (e) { setStatus((e as Error).message); }
    finally { setLoading(false); }
  }

  async function runDiagnostic() {
    if (loading) return;
    setLoading(true); setStatus('');
    try { setStatus((await diagnosePrinter(zebraDraft())).message); }
    catch (e) { setStatus((e as Error).message); }
    finally { setLoading(false); }
  }

  function saveZebra() {
    try { choose(zebraDraft()); }
    catch (e) { setStatus((e as Error).message); }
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
    if (!cleanHost) { setStatus('Informe o IP ou endereço de rede da impressora.'); return; }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setStatus('Informe uma porta válida entre 1 e 65535 (padrão 9100).'); return;
    }
    choose({ name: `Rede ${cleanHost}:${port}`, address: cleanHost, connection: 'network', port, protocol, widthMm });
  }

  function mmInput(label: string, name: LayoutField) {
    return <View style={s.mmField}>
      <Text style={s.miniLabel}>{label}</Text>
      <TextInput style={s.input} value={fields[name]} onChangeText={(value) => setField(name, value)}
        keyboardType="decimal-pad" selectTextOnFocus />
    </View>;
  }

  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <View style={s.overlay}><View style={s.sheet}>
      <View style={s.row}><PrinterIcon color="#66baff" /><Text style={s.title}>Configurar impressora</Text></View>
      <ScrollView style={{ maxHeight: 620 }} contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <Text style={s.note}>O serviço do Android/PDF permanece separado da transmissão térmica direta.</Text>
        <Pressable style={s.option} onPress={() => choose(null)}>
          <View style={s.grow}>
            <Text style={s.text}>Serviço de impressão do Android / PDF</Text>
            <Text style={s.note}>Abre a tela do sistema; não usa o perfil Bluetooth direto.</Text>
          </View>
          {!current && <Check color="#77d8ba" />}
        </Pressable>

        <Text style={s.section}>Perfil de impressão direta</Text>
        <View style={s.chips}>
          <Pressable style={[s.chip, mode === 'zq630' && s.chipActive]} onPress={() => setMode('zq630')}>
            <Text style={[s.chipText, mode === 'zq630' && s.chipTextActive]}>Zebra ZQ630 · 203 dpi</Text>
          </Pressable>
          <Pressable style={[s.chip, mode === 'compatible' && s.chipActive]} onPress={() => setMode('compatible')}>
            <Text style={[s.chipText, mode === 'compatible' && s.chipTextActive]}>Compatível atual</Text>
          </Pressable>
        </View>

        {mode === 'zq630' ? <>
          <Text style={s.note}>Envia CPCL ou ZPL diretamente por Bluetooth clássico. O app não troca a linguagem nem calibra a impressora.</Text>

          <Text style={s.section}>Zebra pareada</Text>
          <Pressable disabled={loading} style={s.option} onPress={loadPaired}>
            <Bluetooth size={18} color="#66baff" />
            <Text style={s.text}>{loading ? 'Aguarde…' : 'Ver dispositivos Bluetooth pareados'}</Text>
          </Pressable>
          {selectedDevice && !paired.some((p) => p.address === selectedDevice.address) && <Pressable style={[s.option, s.selectedOption]}>
            <View style={s.grow}><Text style={s.text}>{selectedDevice.name}</Text><Text style={s.note}>{selectedDevice.address}</Text></View><Check color="#77d8ba" />
          </Pressable>}
          {paired.map((printer) => <Pressable key={printer.address} style={[s.option, selectedAddress === printer.address && s.selectedOption]}
            onPress={() => { setSelectedAddress(printer.address); setStatus(''); }}>
            <View style={s.grow}><Text style={s.text}>{printer.name}</Text><Text style={s.note}>{printer.address}</Text></View>
            {selectedAddress === printer.address && <Check color="#77d8ba" />}
          </Pressable>)}

          <Text style={s.section}>Linguagem</Text>
          <View style={s.chips}>
            {(['cpcl', 'zpl'] as ZebraProtocol[]).map((item) => <Pressable key={item} style={[s.chip, zebraProtocol === item && s.chipActive]}
              onPress={() => { setZebraProtocol(item); setStatus(''); }}>
              <Text style={[s.chipText, zebraProtocol === item && s.chipTextActive]}>{item.toUpperCase()}</Text>
            </Pressable>)}
          </View>
          <Text style={s.note}>Comece por CPCL, identificado nesta unidade. Use “Imprimir teste”; se não imprimir, selecione ZPL e teste uma vez. Salve apenas a linguagem que funcionar.</Text>

          <Text style={s.section}>Dimensão física</Text>
          <View style={s.chips}>
            {(['60x90', '90x60'] as const).map((item) => <Pressable key={item} style={[s.chip, preset === item && s.chipActive]} onPress={() => applyPreset(item)}>
              <Text style={[s.chipText, preset === item && s.chipTextActive]}>{item.replace('x', ' × ')} mm</Text>
            </Pressable>)}
            <View style={[s.chip, preset === 'custom' && s.chipActive]}><Text style={[s.chipText, preset === 'custom' && s.chipTextActive]}>Personalizada</Text></View>
          </View>
          <View style={s.inputRow}>{mmInput('Largura na saída', 'widthMm')}{mmInput('Comprimento no avanço', 'feedLengthMm')}</View>

          <Text style={s.section}>Rotação do conteúdo</Text>
          <View style={s.chips}>{([0, 90] as LabelRotation[]).map((angle) => <Pressable key={angle} style={[s.chip, rotation === angle && s.chipActive]}
            onPress={() => { setRotation(angle); setPreset('custom'); }}><Text style={[s.chipText, rotation === angle && s.chipTextActive]}>{angle}°</Text></Pressable>)}</View>

          <Text style={s.section}>Margens (mm)</Text>
          <View style={s.inputRow}>{mmInput('Esquerda', 'marginLeftMm')}{mmInput('Direita', 'marginRightMm')}</View>
          <View style={s.inputRow}>{mmInput('Superior', 'marginTopMm')}{mmInput('Inferior', 'marginBottomMm')}</View>
          <Text style={s.section}>Ajuste fino (mm)</Text>
          <View style={s.inputRow}>{mmInput('Horizontal X', 'offsetXmm')}{mmInput('Vertical Y', 'offsetYmm')}</View>

          <ZebraLabelPreview layout={previewLayout} />
          <Text style={s.note}>A prévia representa orientação, margens e área livre do QR; confirme a bobina com medida física.</Text>

          <View style={s.inputRow}>
            <Pressable disabled={loading} style={[s.action, loading && s.disabled]} onPress={runTest}><Text style={s.actionText}>Imprimir teste</Text></Pressable>
            <Pressable disabled={loading} style={[s.action, loading && s.disabled]} onPress={runDiagnostic}><Text style={s.actionText}>Diagnosticar</Text></Pressable>
          </View>
          <Pressable disabled={loading} style={[s.save, loading && s.disabled]} onPress={saveZebra}>
            <Check size={18} color="#0b1d2b" /><Text style={s.saveText}>Salvar perfil ZQ630</Text>
          </Pressable>
          <Text style={s.note}>O diagnóstico apenas consulta resposta, mídia, tampa e pausa quando a impressora responde. Não limpa fila nem altera firmware ou calibração.</Text>
        </> : <>
          <Text style={s.note}>Mantém o comportamento das versões anteriores para outras impressoras Bluetooth ou de rede.</Text>
          <Text style={s.section}>Linguagem (Bluetooth / Rede)</Text>
          <View style={s.chips}>{PRINTER_PROTOCOLS.map((item) => <Pressable key={item.id} style={[s.chip, protocol === item.id && s.chipActive]} onPress={() => setProtocol(item.id)}>
            <Text style={[s.chipText, protocol === item.id && s.chipTextActive]}>{item.label}</Text></Pressable>)}</View>
          <Text style={s.note}>{selectedProtocol.hint}</Text>
          <Text style={s.section}>Largura da bobina</Text>
          <View style={s.chips}>{PRINTER_WIDTHS.map((mm) => <Pressable key={mm} style={[s.chip, widthMm === mm && s.chipActive]} onPress={() => setWidthMm(mm)}>
            <Text style={[s.chipText, widthMm === mm && s.chipTextActive]}>{mm} mm</Text></Pressable>)}</View>

          {current && current.profile !== ZQ630_PROFILE && (current.connection ?? 'bluetooth') === 'bluetooth' && <Pressable style={s.option} onPress={() => selectBluetooth(current)}>
            <View style={s.grow}><Text style={s.text}>Aplicar em {current.name}</Text><Text style={s.note}>{protocol.toUpperCase()} · {widthMm} mm · {current.address}</Text></View><Check color="#77d8ba" />
          </Pressable>}
          <Text style={s.section}>Bluetooth</Text>
          <Pressable disabled={loading} style={s.option} onPress={loadPaired}><Text style={s.text}>{loading ? 'Buscando…' : 'Ver impressoras Bluetooth pareadas'}</Text></Pressable>
          {paired.map((printer) => <Pressable key={printer.address} style={s.option} onPress={() => selectBluetooth(printer)}>
            <View style={s.grow}><Text style={s.text}>{printer.name}</Text><Text style={s.note}>{printer.address}</Text></View>
            {current?.address === printer.address && current.profile !== ZQ630_PROFILE && (current.connection ?? 'bluetooth') === 'bluetooth' && <Check color="#77d8ba" />}
          </Pressable>)}
          <Text style={s.section}>Rede Wi-Fi / IP (TCP)</Text>
          <View style={s.row}>
            <TextInput style={[s.input, { flex: 2 }]} value={host} onChangeText={setHost} placeholder="IP (ex.: 192.168.1.50)" placeholderTextColor="#8ea0b5" autoCapitalize="none" autoCorrect={false} />
            <TextInput style={[s.input, { flex: 1 }]} value={portText} onChangeText={setPortText} placeholder="9100" placeholderTextColor="#8ea0b5" keyboardType="number-pad" />
          </View>
          <Pressable style={s.option} onPress={selectNetwork}><Wifi size={17} color="#66baff" /><View style={s.grow}><Text style={s.text}>Usar impressora de rede</Text><Text style={s.note}>{protocol.toUpperCase()} · {widthMm} mm</Text></View>{current?.connection === 'network' && <Check color="#77d8ba" />}</Pressable>
        </>}

        {status ? <Text accessibilityLiveRegion="polite" style={s.status}>{status}</Text> : null}
      </ScrollView>
      <Pressable style={s.close} onPress={close}><Text style={s.text}>Fechar</Text></Pressable>
    </View></View>
  </Modal>;
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: '#0009', justifyContent: 'center', padding: 12 },
  sheet: { backgroundColor: '#182230', padding: 16, gap: 10, borderRadius: 16, maxHeight: '94%' },
  scroll: { gap: 8, paddingBottom: 6 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  grow: { flex: 1 },
  title: { color: 'white', fontSize: 20, fontWeight: '700', flexShrink: 1 },
  section: { color: '#9ecbff', fontSize: 13, fontWeight: '700', marginTop: 8 },
  note: { color: '#bdcbda', fontSize: 13, lineHeight: 18 },
  miniLabel: { color: '#cbd7e3', fontSize: 11, minHeight: 28 },
  status: { color: '#ffe1a8', fontSize: 13, lineHeight: 18, padding: 9, borderRadius: 8, backgroundColor: '#3b3424' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { minHeight: 36, paddingHorizontal: 11, borderRadius: 8, backgroundColor: '#263449', justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#374b66' },
  chipActive: { backgroundColor: '#244a6b', borderColor: '#66baff' },
  chipText: { color: '#d4deea', fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: '#ffffff' },
  input: { minHeight: 44, paddingHorizontal: 10, backgroundColor: '#101a27', borderColor: '#52657a', borderRadius: 8, borderWidth: 1, color: '#f4f7fb', fontSize: 15 },
  mmField: { flex: 1, gap: 4 },
  option: { minHeight: 46, padding: 10, borderRadius: 8, backgroundColor: '#263449', flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 2, borderWidth: 1, borderColor: 'transparent' },
  selectedOption: { borderColor: '#77d8ba', backgroundColor: '#203b3b' },
  text: { color: '#edf4fa', fontSize: 15, fontWeight: '600', flexShrink: 1 },
  action: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#66baff', borderRadius: 8 },
  actionText: { color: '#9ed3ff', fontWeight: '700', fontSize: 13 },
  save: { minHeight: 48, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#85caff', borderRadius: 9 },
  saveText: { color: '#0b1d2b', fontWeight: '800', fontSize: 15 },
  disabled: { opacity: 0.5 },
  close: { minHeight: 44, padding: 10, borderRadius: 8, backgroundColor: '#263449', alignItems: 'center', justifyContent: 'center' },
});
