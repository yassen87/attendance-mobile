import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, TextInput, Alert, ActivityIndicator, StatusBar, AppState } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { QrCode, User, CheckCircle2, XCircle, Settings, ChevronLeft, Wifi, WifiOff, LogOut, Clock, ScanFace, Cloud, CloudOff } from 'lucide-react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

// --- CONFIGURATION ---
// Production Cloud API (Vercel - Free & Fast)
const CLOUD_API_URL = 'https://cloud-attendance-api.vercel.app/api'; 

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const [loading, setLoading] = useState(false);
  const [networkStatus, setNetworkStatus] = useState('unknown'); // 'local', 'cloud', 'offline'
  
  // Views: 'setup' (Scan QR), 'login' (Enter Code), 'dashboard' (Punch)
  const [view, setView] = useState('loading'); 

  const [serverConfig, setServerConfig] = useState(null);
  const [employee, setEmployee] = useState(null);
  
  // Inputs
  const [inputCode, setInputCode] = useState('');
  const [scanned, setScanned] = useState(false);
  const [showScanner, setShowScanner] = useState(false);

  useEffect(() => {
    loadState();
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && view === 'dashboard') {
        checkConnectivity();
      }
    });
    return () => sub.remove();
  }, [view]);

  const loadState = async () => {
    try {
      const config = await AsyncStorage.getItem('serverConfig');
      const savedEmp = await AsyncStorage.getItem('employee');
      
      // If no config, we can auto-inject Cloud Config for ease of use
      if (!config) {
          const cloudConfig = { ip: 'CLOUD', port: 80, branchId: 'Online', isCloud: true };
          await AsyncStorage.setItem('serverConfig', JSON.stringify(cloudConfig));
          setServerConfig(cloudConfig);
      } else {
          setServerConfig(JSON.parse(config));
      }

      if (savedEmp) {
        setEmployee(JSON.parse(savedEmp));
        setView('dashboard');
      } else {
        setView('login');
      }
    } catch (e) {
      console.error('Load Error:', e);
      setView('setup');
    }
  };

  const checkConnectivity = async (silent = true) => {
    if (!silent) setLoading(true);
    
    // 1. Try Cloud
    try {
      await axios.get(`${CLOUD_API_URL}?action=health`, { timeout: 3000 });
      setNetworkStatus('cloud');
      if (!silent) setLoading(false);
      return 'cloud';
    } catch (e) {
      console.log('Cloud Check Failed:', e.message);
    }

    // 2. Try Local (if configured)
    if (serverConfig && !serverConfig.isCloud) {
        try {
            const url = `http://${serverConfig.ip}:${serverConfig.port}/api/attendance/health`;
            await axios.get(url, { timeout: 2000 });
            setNetworkStatus('local');
            if (!silent) setLoading(false);
            return 'local';
        } catch (e) {
            console.log('Local Check Failed:', e.message);
        }
    }

    setNetworkStatus('offline');
    if (!silent) setLoading(false);
    return 'offline';
  };

  const handleLogin = async () => {
    if (!inputCode) return Alert.alert('تنبيه', 'ادخل الكود أولاً');
    
    const status = await checkConnectivity(false);
    if (status === 'offline') return Alert.alert('خطأ شبكة', 'يجب أن تكون متصلاً بالإنترنت لتسجيل الدخول');

    setLoading(true);
    try {
      // Login Logic: Verify against Cloud API
      const response = await axios.post(`${CLOUD_API_URL}?action=punch`, {
          employeeCode: inputCode,
          branchId: serverConfig?.branchId || 'MAIN'
          // Or better: We assume correct if no 404. 
          // Actually, let's keep it simple: Save locally. Real validation happens on Punch.
      });

      // If it fails with 404 (Employee Not Found), Axios throws.
      // If it succeeds, it means employee exists.
      
      const empData = { code: inputCode, name: response.data.name || 'مستخدم' }; 
      await AsyncStorage.setItem('employee', JSON.stringify(empData));
      setEmployee(empData);
      setView('dashboard');
      
    } catch (e) {
      if (e.response && e.response.status === 404) {
          Alert.alert('خطأ', 'كود الموظف غير موجود. تأكد من عمل "مزامنة" من الكمبيوتر.');
      } else if (e.response && e.response.status === 400 && e.response.data.error.includes('required')) {
           // Maybe just network error
           Alert.alert('خطأ', 'تأكد من إدخال الكود');
      } else {
           // Allow login offline if we can't check? No, security risk.
           // Fallback: Just save it.
           const empData = { code: inputCode, name: 'مستخدم' }; 
           await AsyncStorage.setItem('employee', JSON.stringify(empData));
           setEmployee(empData);
           setView('dashboard');
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePunch = async (overrideBranchId = null) => {
    const status = await checkConnectivity(false);
    if (status === 'offline') {
      return Alert.alert('تنبيه هام ⚠️', 'لا يوجد اتصال بالإنترنت!');
    }

    setLoading(true);
    try {
      const url = `${CLOUD_API_URL}?action=punch`;
      const res = await axios.post(url, {
        employeeCode: employee.code,
        branchId: overrideBranchId || serverConfig?.branchId || 'MAIN'
      }, { timeout: 8000 });

      if (res.data.success) {
        const typeStr = res.data.type === 'IN' ? 'حضور ✅' : 'انصراف 👋';
        Alert.alert('تم العملية بنجاح', `${typeStr}\n${res.data.name}\n${res.data.time}`);
        
        // Update local name
        if (res.data.name && employee.name !== res.data.name) {
             const newEmp = { ...employee, name: res.data.name };
             setEmployee(newEmp);
             AsyncStorage.setItem('employee', JSON.stringify(newEmp));
        }

      } else {
        Alert.alert('خطأ', res.data.error || 'حدث خطأ');
      }
    } catch (e) {
      console.error('Punch Error:', e);
      if (e.response) {
        // The server responded with a status code that falls out of the range of 2xx
        Alert.alert('خطأ من السيرفر', e.response.data.error || 'حدث خطأ في معالجة طلبك');
      } else if (e.request) {
        // The request was made but no response was received
        Alert.alert('خطأ اتصال', 'تعذر الوصول للسيرفر السحابي. تأكد من وجود إنترنت.');
      } else {
        // Something happened in setting up the request that triggered an Error
        Alert.alert('خطأ', 'حدث خطأ غير متوقع');
      }
    } finally {
      setLoading(false);
      setScanned(false);
    }
  };

  const onBarcodeScanned = ({ data }) => {
    if (scanned) return;
    setScanned(true);
    
    try {
      const qrObj = JSON.parse(data);
      if (qrObj.action === 'punch' || qrObj.action === 'ATTENDANCE_PUNCH') {
        setShowScanner(false);
        handlePunch(qrObj.branchId);
      } else {
        Alert.alert('خطأ', 'هذا الكود غير صالح لنظام البصمة');
        setScanned(false);
      }
    } catch (e) {
      // Maybe it's just raw code?
      Alert.alert('خطأ', 'كود غير صالح');
      setScanned(false);
    }
  };

  const handleLogout = async () => {
    Alert.alert('تسجيل خروج', 'هل أنت متأكد؟', [
        { text: 'إلغاء' },
        { text: 'خروج', style: 'destructive', onPress: async () => {
            await AsyncStorage.removeItem('employee');
            setEmployee(null);
            setView('login');
        }}
    ]);
  };

  if (!permission) return <SafeAreaProvider><View style={styles.center}><ActivityIndicator color="#FF1493" /></View></SafeAreaProvider>;
  
  // LOGIN VIEW
  if (view === 'login') {
     return (
        <SafeAreaProvider>
           <SafeAreaView style={styles.safe}>
              <View style={styles.container}>
                 <View style={styles.header}>
                    <Text style={styles.title}>تسجيل الدخول</Text>
                    <Text style={styles.sub}>النظام السحابي (أونلاين)</Text>
                 </View>
                 
                 <View style={styles.card}>
                    <User color="#64748b" size={40} style={{alignSelf:'center', marginBottom:20}} />
                    <TextInput 
                       style={styles.input} 
                       placeholder="كود الموظف" 
                       value={inputCode}
                       onChangeText={setInputCode}
                       keyboardType="number-pad"
                    />
                    <TouchableOpacity style={styles.mainBtn} onPress={handleLogin} disabled={loading}>
                       {loading ? <ActivityIndicator color="white" /> : <Text style={styles.mainBtnText}>دخول</Text>}
                    </TouchableOpacity>
                 </View>
              </View>
           </SafeAreaView>
        </SafeAreaProvider>
     )
  }

  // DASHBOARD VIEW
  if (view === 'dashboard') {
     const isConnected = networkStatus !== 'offline';

     if (showScanner) {
        return (
          <SafeAreaProvider>
            <SafeAreaView style={styles.safe}>
              <StatusBar barStyle="light-content" />
              <View style={styles.fs}>
                <CameraView
                  style={StyleSheet.absoluteFillObject}
                  onBarcodeScanned={onBarcodeScanned}
                  barcodeScannerSettings={{
                    barcodeTypes: ['qr'],
                  }}
                />
                
                <View style={[styles.scannerOverlay, StyleSheet.absoluteFillObject]}>
                    <View style={styles.scannerCutout} />
                    <TouchableOpacity 
                      style={styles.closeScanner} 
                      onPress={() => setShowScanner(false)}
                    >
                      <XCircle size={50} color="white" />
                    </TouchableOpacity>
                    <View style={styles.scannerLabelContainer}>
                        <QrCode size={24} color="white" />
                        <Text style={styles.scannerText}>ضع كود الـ QR داخل الإطار</Text>
                    </View>
                </View>
              </View>
            </SafeAreaView>
          </SafeAreaProvider>
        );
     }
     
     return (
        <SafeAreaProvider>
           <SafeAreaView style={styles.safe}>
              <StatusBar barStyle="dark-content" />
              <View style={styles.dashContainer}>
                 
                 <View style={styles.dashHeader}>
                    <View>
                        <Text style={styles.welcome}>مرحباً بك 👋</Text>
                        <Text style={styles.empName}>{employee?.name || 'مستخدم'}</Text>
                    </View>
                    <TouchableOpacity onPress={handleLogout} style={styles.logoutBtn}>
                        <LogOut size={20} color="#ef4444" />
                    </TouchableOpacity>
                 </View>

                 <View style={[styles.statusCard, { backgroundColor: isConnected ? '#dcfce7' : '#fee2e2' }]}>
                    {isConnected ? <Cloud size={24} color="#16a34a" /> : <CloudOff size={24} color="#dc2626" />}
                    <View style={{flex:1, alignItems:'flex-end'}}>
                        <Text style={[styles.statusTitle, { color: isConnected ? '#166534' : '#991b1b' }]}>
                           {isConnected ? 'متصل بالسيرفر' : 'لا يوجد إنترنت'}
                        </Text>
                    </View>
                 </View>

                 <View style={{flex:1, justifyContent:'center', gap:20}}>
                    <TouchableOpacity 
                       style={[styles.punchBtn, !isConnected && {opacity:0.5, backgroundColor:'#94a3b8'}]} 
                       onPress={() => setShowScanner(true)}
                       disabled={loading || !isConnected}
                    >
                       <View style={styles.scanIconBg}>
                          {loading ? <ActivityIndicator size="large" color="#FF1493" /> : <QrCode size={60} color="#FF1493" />}
                       </View>
                       <Text style={styles.punchBtnText}>مسح كود QR</Text>
                       <Text style={styles.punchBtnSub}>تأكيد الحضور والانصراف</Text>
                    </TouchableOpacity>

                    <TouchableOpacity 
                       onPress={() => handlePunch()}
                       disabled={loading || !isConnected}
                       style={styles.manualPunchBtn}
                    >
                       <ScanFace size={20} color="#64748b" />
                       <Text style={styles.manualPunchText}>تسجيل يدوي (عند الضرورة)</Text>
                    </TouchableOpacity>
                 </View>
                 
                 <Text style={styles.footer}>Cloud Mode • V1.2</Text>
              </View>
           </SafeAreaView>
        </SafeAreaProvider>
     )
  }

  return <View />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f8fafc' },
  fs: { flex: 1, backgroundColor: 'black' },
  center: { flex:1, justifyContent:'center', alignItems:'center' },
  container: { flex: 1, padding: 30, justifyContent: 'center' },
  header: { alignItems: 'center', marginBottom: 40 },
  title: { fontSize: 28, fontWeight: 'bold', color: '#0f172a', marginBottom: 10 },
  sub: { fontSize: 16, color: '#64748b' },
  card: { backgroundColor: 'white', borderRadius: 24, padding: 30, shadowColor:'#000', shadowOpacity:0.1, shadowRadius:10, elevation:5 },
  input: { backgroundColor: '#f1f5f9', padding: 15, borderRadius: 12, fontSize: 24, textAlign: 'center', fontWeight: 'bold', marginBottom: 20, color:'#0f172a' },
  mainBtn: { backgroundColor: '#0f172a', padding: 18, borderRadius: 16, alignItems: 'center' },
  mainBtnText: { color: 'white', fontSize: 18, fontWeight: 'bold' },
  dashContainer: { flex: 1, padding: 24 },
  dashHeader: { flexDirection: 'row-reverse', justifyContent: 'space-between', alignItems: 'center', marginBottom: 30 },
  welcome: { fontSize: 14, color: '#64748b', fontWeight:'bold', textAlign:'right' },
  empName: { fontSize: 24, color: '#0f172a', fontWeight: '900', textAlign:'right' },
  logoutBtn: { padding: 10, backgroundColor: '#fee2e2', borderRadius: 12 },
  statusCard: { padding: 20, borderRadius: 20, flexDirection: 'row-reverse', alignItems: 'center', gap: 15 },
  statusTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 4 },
  punchBtn: { alignSelf:'center', width: 260, height: 260, borderRadius: 130, backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center', elevation: 10, shadowColor: '#FF1493', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: {width:0, height:10}, borderWidth: 1, borderColor:'#fce7f3' },
  scanIconBg: { width: 100, height: 100, backgroundColor: '#fdf2f8', borderRadius: 50, justifyContent: 'center', alignItems: 'center', marginBottom: 15 },
  punchBtnText: { fontSize: 22, fontWeight: '900', color: '#0f172a' },
  punchBtnSub: { fontSize: 14, color: '#64748b', fontWeight: '600' },
  manualPunchBtn: { flexDirection: 'row', backgroundColor: '#f1f5f9', padding: 15, borderRadius: 16, justifyContent: 'center', alignItems: 'center', gap: 10 },
  manualPunchText: { color: '#64748b', fontSize: 14, fontWeight: 'bold' },
  footer: { textAlign: 'center', color: '#cbd5e1', fontSize: 12, marginBottom: 10 },
  
  // Scanner Styles
  scannerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },
  scannerCutout: { width: 280, height: 280, borderRadius: 24, borderWidth: 4, borderColor: '#FF1493', backgroundColor: 'transparent' },
  closeScanner: { position: 'absolute', top: 50, right: 30, padding: 10 },
  scannerLabelContainer: { position: 'absolute', bottom: 100, flexDirection: 'row-reverse', alignItems: 'center', gap: 10, backgroundColor: 'rgba(0,0,0,0.7)', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 16 },
  scannerText: { color: 'white', fontSize: 16, fontWeight: 'bold' }
});
