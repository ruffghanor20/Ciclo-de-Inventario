import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ZebraLabelLayout } from '../services/labelPrinter';

const MAX_WIDTH = 286;
const MAX_HEIGHT = 190;

export function ZebraLabelPreview({ layout }: { layout: ZebraLabelLayout }) {
  const scale = Math.min(MAX_WIDTH / layout.widthMm, MAX_HEIGHT / layout.feedLengthMm);
  const width = Math.max(92, layout.widthMm * scale);
  const height = Math.max(72, layout.feedLengthMm * scale);
  const left = ((layout.marginLeftMm + layout.offsetXmm) / layout.widthMm) * width;
  const right = ((layout.marginRightMm - layout.offsetXmm) / layout.widthMm) * width;
  const top = ((layout.marginTopMm + layout.offsetYmm) / layout.feedLengthMm) * height;
  const bottom = ((layout.marginBottomMm - layout.offsetYmm) / layout.feedLengthMm) * height;
  const portrait = layout.rotation === 90;

  return <View style={s.wrap}>
    <Text style={s.measure}>{layout.widthMm} mm na saída × {layout.feedLengthMm} mm no avanço</Text>
    <View style={[s.label, { width, height }]}>
      <View style={[s.printArea, {
        left: Math.max(0, left),
        right: Math.max(0, right),
        top: Math.max(0, top),
        bottom: Math.max(0, bottom),
      }]}>
        <View style={[s.mockText, portrait ? s.portraitText : s.landscapeText]}>
          <View style={s.lineStrong} /><View style={s.line} /><View style={s.lineShort} />
        </View>
        <View style={[s.qrKeepOut, portrait ? s.qrPortrait : s.qrLandscape]}>
          <View style={s.qrInner}><Text style={s.qrText}>QR</Text></View>
        </View>
      </View>
      <Text style={s.feed}>avanço ↓</Text>
    </View>
    <Text style={s.legend}>Borda externa = etiqueta · tracejado = área útil · QR sem sobreposição</Text>
  </View>;
}

const s = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 6, paddingVertical: 8 },
  measure: { color: '#dbe8f5', fontSize: 12, fontWeight: '700' },
  label: { backgroundColor: '#ffffff', borderWidth: 2, borderColor: '#78c8ff', position: 'relative', overflow: 'hidden' },
  printArea: { position: 'absolute', borderWidth: 1, borderStyle: 'dashed', borderColor: '#536679', overflow: 'hidden' },
  mockText: { position: 'absolute', gap: 4 },
  landscapeText: { left: '5%', top: '12%', width: '48%' },
  portraitText: { left: '10%', top: '5%', width: '80%' },
  lineStrong: { height: 5, width: '84%', backgroundColor: '#14202b' },
  line: { height: 3, width: '100%', backgroundColor: '#52606c' },
  lineShort: { height: 3, width: '68%', backgroundColor: '#52606c' },
  qrKeepOut: { position: 'absolute', borderWidth: 1, borderColor: '#cf5c5c', backgroundColor: '#fff' },
  qrLandscape: { width: '36%', aspectRatio: 1, right: '4%', top: '12%' },
  qrPortrait: { width: '58%', aspectRatio: 1, left: '21%', bottom: '5%' },
  qrInner: { flex: 1, margin: '12%', backgroundColor: '#101820', justifyContent: 'center', alignItems: 'center' },
  qrText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  feed: { position: 'absolute', right: 3, bottom: 2, color: '#9b2638', fontSize: 8, fontWeight: '700' },
  legend: { color: '#9fb0c3', fontSize: 11, textAlign: 'center' },
});
