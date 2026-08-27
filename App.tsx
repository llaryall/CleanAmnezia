import React, {useCallback, useState} from 'react';
import {
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  Pressable,
  View,
  Alert,
  Share,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {scanIPs, ScanResult} from './src/lib/scanner';
import {WARP_RANGES, DEFAULT_WG_PORTS} from './src/lib/ranges';
import {fetchWARPConfig, generateAmneziaWGConfig} from './src/lib/config';

const C = {
  bg: '#0a0e17',
  card: '#111827',
  cardBorder: '#1f2937',
  accent: '#22d3ee',
  purple: '#a78bfa',
  green: '#4ade80',
  yellow: '#facc15',
  orange: '#fb923c',
  red: '#f87171',
  text: '#e5e7eb',
  dim: '#6b7280',
};

type Screen = 'scan' | 'config';

export default function App() {
  const [screen, setScreen] = useState<Screen>('scan');

  // scanner state
  const [targetClean, setTargetClean] = useState('10');
  const [portsText, setPortsText] = useState('2408,500,4500');
  const [verifyHTTPS, setVerifyHTTPS] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [results, setResults] = useState<ScanResult[]>([]);
  const [progress, setProgress] = useState({tested: 0, found: 0});
  const [selectedEndpoint, setSelectedEndpoint] = useState<string | null>(null);

  // config state
  const [manualEndpoint, setManualEndpoint] = useState('');
  const [configText, setConfigText] = useState('');
  const [generating, setGenerating] = useState(false);

  const activeEndpoint = selectedEndpoint || manualEndpoint || null;

  const handleScan = useCallback(async () => {
    if (scanning) {
      return;
    }
    const ports = portsText
      .split(',')
      .map(s => parseInt(s.trim(), 10))
      .filter(p => Number.isInteger(p) && p > 0 && p < 65536);
    if (ports.length === 0) {
      Alert.alert('No ports', 'Enter at least one valid port.');
      return;
    }

    setResults([]);
    setProgress({tested: 0, found: 0});
    setScanning(true);
    setSelectedEndpoint(null);

    try {
      await scanIPs({
        targetClean: parseInt(targetClean, 10) || 10,
        concurrency: 12,
        ports,
        ranges: WARP_RANGES,
        verifyHTTPS,
        onProgress: (result, tested, foundClean) => {
          setProgress({tested, found: foundClean});
          if (result.status !== 'dead') {
            setResults(prev => {
              if (prev.some(r => r.ip === result.ip && r.port === result.port)) {
                return prev;
              }
              return [...prev, result].sort((a, b) => a.latency - b.latency);
            });
          }
        },
      });
    } catch (e) {
      Alert.alert('Scan error', e instanceof Error ? e.message : String(e));
    } finally {
      setScanning(false);
    }
  }, [scanning, portsText, targetClean, verifyHTTPS]);

  const handleGenerate = useCallback(async () => {
    if (!activeEndpoint || generating) {
      return;
    }
    setGenerating(true);
    setConfigText('');
    try {
      const warpConfig = await fetchWARPConfig();
      const awg = generateAmneziaWGConfig(warpConfig, activeEndpoint);
      setConfigText(awg);
    } catch (e) {
      Alert.alert(
        'Generation failed',
        e instanceof Error ? e.message : String(e),
      );
    } finally {
      setGenerating(false);
    }
  }, [activeEndpoint, generating]);

  const handleCopy = useCallback(async () => {
    if (!configText) {
      return;
    }
    try {
      Clipboard.setStringAsync(configText);
      Alert.alert('Copied', 'Config copied to clipboard.');
    } catch {
      Alert.alert('Error', 'Could not copy to clipboard.');
    }
  }, [configText]);

  const handleShare = useCallback(async () => {
    if (!configText) {
      return;
    }
    try {
      await Share.share({title: 'AmneziaWG Config', message: configText});
    } catch {}
  }, [configText]);

  const latencyColor = (ms: number) =>
    ms < 200 ? C.green : ms < 500 ? C.yellow : C.orange;

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      {/* header */}
      <View style={styles.header}>
        <Text style={styles.title}>CLEANAMNEZIA</Text>
        <Text style={styles.subtitle}>WARP Scanner + AmneziaWG</Text>
      </View>

      {/* tabs */}
      <View style={styles.tabs}>
        <Pressable
          style={[styles.tab, screen === 'scan' && styles.tabActive]}
          onPress={() => setScreen('scan')}>
          <Text
            style={[
              styles.tabText,
              screen === 'scan' && styles.tabTextActive,
            ]}>
            Scanner
          </Text>
        </Pressable>
        <Pressable
          style={[styles.tab, screen === 'config' && styles.tabActive]}
          onPress={() => setScreen('config')}>
          <Text
            style={[
              styles.tabText,
              screen === 'config' && styles.tabTextActive,
            ]}>
            Config
          </Text>
        </Pressable>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled">
        {screen === 'scan' ? (
          <>
            {/* controls */}
            <View style={styles.card}>
              <Text style={styles.label}>TARGET CLEAN ENDPOINTS</Text>
              <TextInput
                style={styles.input}
                value={targetClean}
                onChangeText={setTargetClean}
                keyboardType="number-pad"
                placeholder="10"
                placeholderTextColor={C.dim}
              />

              <Text style={styles.label}>
                WG PORTS (comma separated)
              </Text>
              <TextInput
                style={styles.input}
                value={portsText}
                onChangeText={setPortsText}
                keyboardType="numbers-and-punctuation"
                autoCapitalize="none"
                placeholder="2408,500,4500"
                placeholderTextColor={C.dim}
              />
              <Pressable
                onPress={() => setPortsText(DEFAULT_WG_PORTS.join(','))}
                style={styles.smallBtn}>
                <Text style={styles.smallBtnText}>Reset to defaults</Text>
              </Pressable>

              <Pressable
                style={styles.checkRow}
                onPress={() => setVerifyHTTPS(v => !v)}>
                <View
                  style={[styles.checkbox, verifyHTTPS && styles.checked]}>
                  {verifyHTTPS && (
                    <Text style={styles.checkMark}>✓</Text>
                  )}
                </View>
                <Text style={styles.checkLabel}>
                  Verify via HTTPS (real latency, slower)
                </Text>
              </Pressable>

              <Pressable
                style={[styles.scanBtn, scanning && styles.btnDisabled]}
                onPress={handleScan}
                disabled={scanning}>
                <Text style={styles.scanBtnText}>
                  {scanning
                    ? `Scanning… ${progress.found} found / ${progress.tested} tested`
                    : 'SCAN FROM MY NETWORK'}
                </Text>
              </Pressable>
            </View>

            {/* results */}
            <View style={styles.card}>
              <Text style={styles.label}>
                RESULTS — MEASURED ON YOUR CONNECTION
              </Text>
              {results.length === 0 ? (
                <Text style={styles.empty}>
                  {scanning ? 'Probing endpoints…' : 'No results yet. Hit SCAN.'}
                </Text>
              ) : (
                results.map(r => {
                  const key = `${r.ip}:${r.port}`;
                  const sel = selectedEndpoint === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() =>
                        setSelectedEndpoint(sel ? null : key)
                      }
                      style={[styles.resultRow, sel && styles.resultSel]}>
                      <View style={{flexDirection: 'row', alignItems: 'center'}}>
                        <View
                          style={[
                            styles.dot,
                            {
                              backgroundColor:
                                r.status === 'healthy'
                                  ? C.green
                                  : C.yellow,
                            },
                          ]}
                        />
                        <Text style={styles.resultIp}>{key}</Text>
                      </View>
                      <Text
                        style={[
                          styles.resultMs,
                          {color: latencyColor(r.latency)},
                        ]}>
                        {r.latency > 0 ? `${r.latency}ms` : '—'}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          </>
        ) : (
          <>
            {/* config tab */}
            <View style={styles.card}>
              <Text style={styles.label}>ENDPOINT (ip:port)</Text>
              <TextInput
                style={styles.input}
                value={selectedEndpoint ?? manualEndpoint}
                onChangeText={t => {
                  setManualEndpoint(t);
                  setSelectedEndpoint(null);
                }}
                autoCapitalize="none"
                keyboardType="numbers-and-punctuation"
                placeholder={
                  selectedEndpoint
                    ? selectedEndpoint
                    : 'pick from scan or type here'
                }
                placeholderTextColor={C.dim}
                editable={!selectedEndpoint}
              />
              {!activeEndpoint && (
                <Text style={styles.warn}>
                  Select an endpoint from the Scanner tab or type one.
                </Text>
              )}

              <Pressable
                style={[
                  styles.scanBtn,
                  (!activeEndpoint || generating) && styles.btnDisabled,
                ]}
                onPress={handleGenerate}
                disabled={!activeEndpoint || generating}>
                <Text style={styles.scanBtnText}>
                  {generating
                    ? 'Registering with WARP…'
                    : 'GENERATE AMNEZIAWG CONFIG'}
                </Text>
              </Pressable>
            </View>

            {configText !== '' && (
              <View style={styles.card}>
                <Text style={styles.label}>CONFIG</Text>
                <TextInput
                  style={styles.configBox}
                  value={configText}
                  editable={false}
                  multiline
                />
                <View style={{flexDirection: 'row', gap: 8}}>
                  <Pressable style={[styles.actionBtn, {flex: 1}]} onPress={handleCopy}>
                    <Text style={styles.actionBtnText}>COPY</Text>
                  </Pressable>
                  <Pressable style={[styles.actionBtn, {flex: 1}]} onPress={handleShare}>
                    <Text style={styles.actionBtnText}>SHARE</Text>
                  </Pressable>
                </View>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: C.bg},
  header: {alignItems: 'center', paddingVertical: 14},
  title: {
    color: C.text,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 3,
  },
  subtitle: {
    color: C.dim,
    fontSize: 11,
    letterSpacing: 2,
    marginTop: 2,
    textTransform: 'uppercase',
  },
  tabs: {
    flexDirection: 'row',
    marginHorizontal: 16,
    borderRadius: 10,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.cardBorder,
    overflow: 'hidden',
  },
  tab: {flex: 1, paddingVertical: 10, alignItems: 'center'},
  tabActive: {backgroundColor: '#164e63'},
  tabText: {color: C.dim, fontWeight: '600', fontSize: 13},
  tabTextActive: {color: C.accent},
  scroll: {flex: 1},
  scrollContent: {padding: 16, paddingBottom: 40, gap: 12},
  card: {
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.cardBorder,
    padding: 14,
    gap: 8,
  },
  label: {
    color: C.dim,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  input: {
    backgroundColor: '#0d1320',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.cardBorder,
    color: C.text,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
  },
  smallBtn: {alignSelf: 'flex-start'},
  smallBtnText: {color: C.accent, fontSize: 12},
  checkRow: {flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4},
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: C.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: {backgroundColor: C.accent, borderColor: C.accent},
  checkMark: {color: C.bg, fontSize: 12, fontWeight: '900'},
  checkLabel: {color: C.text, fontSize: 13},
  scanBtn: {
    backgroundColor: '#164e63',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 6,
  },
  scanBtnText: {color: C.accent, fontWeight: '800', fontSize: 13, letterSpacing: 1},
  btnDisabled: {opacity: 0.45},
  empty: {color: C.dim, fontSize: 13, textAlign: 'center', paddingVertical: 20},
  resultRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0d1320',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.cardBorder,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  resultSel: {borderColor: C.accent, backgroundColor: '#0e2a33'},
  dot: {width: 8, height: 8, borderRadius: 4, marginRight: 8},
  resultIp: {color: C.text, fontFamily: 'monospace', fontSize: 13},
  resultMs: {fontWeight: '700', fontSize: 13},
  warn: {color: C.yellow, fontSize: 12},
  configBox: {
    backgroundColor: '#0d1320',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.cardBorder,
    color: C.green,
    fontFamily: 'monospace',
    fontSize: 11,
    minHeight: 220,
    textAlignVertical: 'top',
    padding: 10,
  },
  actionBtn: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.cardBorder,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  actionBtnText: {color: C.text, fontWeight: '700', fontSize: 12, letterSpacing: 1},
});
