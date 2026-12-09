import { midiEngine } from './midiEngine';
import { bleMidiService } from './bleMidiService';
import { loadSavedSmartModelId, getSmartModelSpec } from './protocolRouter';

export type SentinelScenario = 'unrecognized_cable' | 'recognized_no_signal';

export type KeyboardFamily = 'korg_kronos' | 'korg_pa' | 'yamaha' | 'generic';

export interface SentinelAlert {
  id: string;
  scenario: SentinelScenario;
  keyboardFamily: KeyboardFamily;
  deviceName: string;
  bannerTextAr: string;
  bannerTextEn: string;
  actionHintAr: string;
  actionHintEn: string;
  copilotGuideAr: string;
  copilotGuideEn: string;
  createdAt: number;
}

export const UNRECOGNIZED_CABLE_BANNER_AR =
  'تنبيه ذكي: لم يتم التعرف على الكابل بعد — تأكد من تفعيل OTG في إعدادات الهاتف وأن الكابل يدعم نقل البيانات، اضغط هنا لأرشدك خطوة بخطوة وأنا معك في كل شيء!';

export const UNRECOGNIZED_CABLE_BANNER_EN =
  'Smart Alert: Cable not recognized yet — verify OTG is enabled in phone settings and your cable supports data transfer. Tap here for step-by-step guidance!';

type AlertSubscriber = (alert: SentinelAlert | null) => void;

export const DISMISS_SENTINEL_EVENT = 'korg-dismiss-midi-sentinel';
export const TRIGGER_SENTINEL_CHECK_EVENT = 'korg-trigger-midi-sentinel-check';

function detectKeyboardFamily(deviceName: string): KeyboardFamily {
  const lower = (deviceName || '').toLowerCase();
  if (/kronos|nautilus|triton|\bm3\b|\bm50\b|krome|kross/i.test(lower)) {
    return 'korg_kronos';
  }
  if (/korg|\bpa\s*\d|pa5x|pa4x|pa3x|pa2x|pa1x|pa1000|pa700|pa600|pa800|pa900|pa500/i.test(lower)) {
    return 'korg_pa';
  }
  if (/yamaha|psr|genos|montage|modx|motif|tyros|or700|sx900|sx700|a5000|a3000/i.test(lower)) {
    return 'yamaha';
  }

  // Fallback purely for diagnostic text (never alters MIDI channels or model settings)
  const savedSpec = getSmartModelSpec(loadSavedSmartModelId());
  if (savedSpec.brand === 'yamaha') return 'yamaha';
  if (savedSpec.id === 'synth_kronos' || savedSpec.id === 'synth_m3_triton') return 'korg_kronos';
  if (savedSpec.brand === 'korg') return 'korg_pa';
  return 'generic';
}

function buildScenarioBTexts(family: KeyboardFamily, deviceName: string, sysexBlocked: boolean, noInputPort: boolean) {
  const displayDev = deviceName || 'الأورج المتصل';

  if (family === 'korg_kronos') {
    const sysexNoteAr = sysexBlocked
      ? ' (ملاحظة: صلاحية SysEx في المتصفح غير مفعلة بعد)'
      : '';
    const bannerTextAr = `تنبيه ذكي (${displayDev}): الكابل متصل ولكن لا توجد استجابة MIDI${sysexNoteAr} — تأكد من GLOBAL > MIDI > MIDI Channel = Ch 1 وتفعيل Program/Bank Change و SysEx. اضغط هنا لأرشدك خطوة بخطوة!`;
    const bannerTextEn = `Smart Alert (${displayDev}): Connected with zero MIDI response — check GLOBAL > MIDI > MIDI Channel = Ch 1 and enable Program/Bank Change & SysEx. Tap for guided help!`;

    const copilotGuideAr = [
      `تم اكتشاف جهازك (${displayDev}) بنجاح، لكن الطبيب الاستباقي لاحظ عدم وصول أي إشارة MIDI من الأورج حتى الآن${noInputPort ? ' (منفذ MIDI IN غير مستجيب)' : ''}.`,
      '',
      'لم يتم تغيير أي قناة أو صوت تلقائياً حفاظاً على إعداداتك. راجع هذه الخطوات الثلاث داخل الكرونوس / وورك ستيشن:',
      '1. على شاشة الأورج اضغط زر GLOBAL ثم تبويب MIDI.',
      '2. تأكد أن MIDI Channel = Ch 1 وأن Local Control / Receive Ext و Bank/Program Change مفعّلة (وليست محظورة في MIDI Filter).',
      '3. فعّل استقبال SysEx حتى يعمل التشريق وتبديل البرامج الفوري، ثم اضغط أي مفتاح على الأورج للتأكد.',
      '',
      'أنا معك خطوة بخطوة — أخبرني بالصوت أو الكتابة ما الذي يظهر على شاشة أورجك الآن وسأتابع معك حتى يعمل 100%.',
    ].join('\n');

    const copilotGuideEn = [
      `Your keyboard (${displayDev}) is detected, but zero MIDI response was received so far.`,
      '',
      'No channels or presets were modified automatically. Check these steps on your Kronos/Workstation:',
      '1. Press GLOBAL > MIDI tab on your keyboard.',
      '2. Verify MIDI Channel = Ch 1 and Bank/Program Change are enabled (not filtered).',
      '3. Enable SysEx receive for real-time scale tuning, then press a key to verify signal.',
    ].join('\n');

    return { bannerTextAr, bannerTextEn, copilotGuideAr, copilotGuideEn };
  }

  if (family === 'korg_pa') {
    const bannerTextAr = `تنبيه ذكي (${displayDev}): الكابل متصل ولكن الأورج لا يستجيب بعد — تأكد في الأورج من GLOBAL > MIDI > MIDI IN/OUT Presets (القناة Ch 16 = Control) وإلغاء فلتر SysEx. اضغط هنا للحل خطوة بخطوة!`;
    const bannerTextEn = `Smart Alert (${displayDev}): Connected with no MIDI response — check GLOBAL > MIDI > MIDI IN/OUT Presets (Ch 16 = Control) and uncheck SysEx filters. Tap for step-by-step help!`;

    const copilotGuideAr = [
      `تم التعرف على أورج (${displayDev}) على الكابل، ولكن لم تصل أي إشارة MIDI IN أو رد استجابة من الأورج حتى الآن.`,
      '',
      'للحفاظ على أمان قنواتك (Ch 1..16) لم أعدّل أي إعداد تلقائياً. تفقّد هذه النقاط داخل الكورج Pa:',
      '1. اضغط زر GLOBAL > MIDI ثم اختر MIDI IN/OUT Presets (مثلاً Tablet / Default أو Master).',
      '2. افتح تبويب MIDI IN Channels وتأكد أن القناة Ch 16 مضبوطة على Control (للتحكم بالأصوات والبيرفورمانس) وأن Ch 1..3 مفعلة للـ Upper.',
      '3. افتح تبويب MIDI IN Filters وتأكد من إزالة علامة الصح (الحظر) عن SysEx و Program Change و Control Change.',
      '',
      'جرب عزف نوتة الآن أو اضغط مقاماً — وإذا احتجت متابعة أي قائمة في شاشة الأورج كلمني فوراً!',
    ].join('\n');

    const copilotGuideEn = [
      `Detected (${displayDev}), but zero MIDI response arrived yet.`,
      '',
      'Your saved channels (Ch 1..16) were left untouched. Check these steps on your Korg Pa:',
      '1. Open GLOBAL > MIDI > MIDI IN/OUT Presets.',
      '2. In MIDI IN Channels, ensure Ch 16 = Control and Ch 1..3 match Upper 1..3.',
      '3. In MIDI IN Filters, uncheck SysEx, Program Change, and Control Change blocks.',
    ].join('\n');

    return { bannerTextAr, bannerTextEn, copilotGuideAr, copilotGuideEn };
  }

  if (family === 'yamaha') {
    const bannerTextAr = `تنبيه ذكي (${displayDev}): تم التعرف على الياماها لكن لا توجد استجابة MIDI — تحقق من FUNCTION > MIDI > All Parts وتفعيل Receive SysEx والتوصيل بمنفذ USB TO HOST. اضغط هنا للإرشاد!`;
    const bannerTextEn = `Smart Alert (${displayDev}): Yamaha detected with zero MIDI response — check FUNCTION > MIDI > All Parts, SysEx Receive, and rear USB TO HOST port. Tap for guidance!`;

    const copilotGuideAr = [
      `تم التعرف على أورج ياماها (${displayDev}) بنجاح، ولكن لم تُرصد استجابة MIDI بعد.`,
      '',
      'لم أقم بأي تعديل تلقائي على قنواتك أو أصواتك. راجع هذه الإعدادات على الياماها:',
      '1. تأكد أن الكابل موصول بمنفذ USB TO HOST (المربع الخلفي) وليس بمنفذ الفلاشة USB TO DEVICE.',
      '2. افتح FUNCTION > MIDI (أو MENU > MIDI) واختر Preset: All Parts أو فعّل Receive على القنوات المطلوبة و Ch 16 Control.',
      '3. تأكد من تفعيل Receive System Exclusive (SysEx) والضغط على ENTER لحفظ الضبط، ثم اعزف نوتة على الكيبورد للتأكيد.',
      '',
      'أنا معك خطوة بخطوة — أخبرني بموديل أورجك أو ما يظهر أمامك الآن.',
    ].join('\n');

    const copilotGuideEn = [
      `Yamaha (${displayDev}) detected, but zero MIDI response arrived yet.`,
      '',
      'No channels or presets were modified automatically. Check these settings on Yamaha:',
      '1. Confirm cable is plugged into rear USB TO HOST (not USB TO DEVICE).',
      '2. Open FUNCTION > MIDI and select All Parts / verify Receive channels.',
      '3. Enable System Exclusive (SysEx) receive and play a key to confirm.',
    ].join('\n');

    return { bannerTextAr, bannerTextEn, copilotGuideAr, copilotGuideEn };
  }

  const bannerTextAr = `تنبيه ذكي (${displayDev}): الجهاز متصل ولكن لا توجد استجابة MIDI — راجع إعدادات GLOBAL > MIDI وتفعيل USB MIDI IN/OUT وإلغاء حظر SysEx. اضغط هنا لأرشدك خطوة بخطوة!`;
  const bannerTextEn = `Smart Alert (${displayDev}): Device connected with no MIDI response — check GLOBAL > MIDI (USB MIDI IN/OUT & SysEx enabled). Tap for guided steps!`;

  const copilotGuideAr = [
    `تم التعرف على جهاز MIDI (${displayDev})، لكن لم تصل استجابة MIDI من الأورج حتى الآن.`,
    '',
    'لم يتم تغيير أي قناة أو صوت تلقائياً. تفقّد الآتي على الأورج:',
    '1. ادخل إلى GLOBAL > MIDI أو SYSTEM > MIDI في الأورج وتأكد أن USB MIDI IN/OUT مفعّل.',
    '2. أزل أي فلتر يمنع استقبال SysEx أو Program Change أو Bank Select.',
    '3. تأكد من اختيار منفذ IN و OUT الصحيحين في صفحة الإعدادات ثم جرّب العزف.',
  ].join('\n');

  const copilotGuideEn = [
    `Detected MIDI device (${displayDev}), but zero MIDI response was observed.`,
    '',
    'No settings were modified automatically. Verify USB MIDI IN/OUT and unblocked SysEx/Program Change in keyboard GLOBAL > MIDI settings.',
  ].join('\n');

  return { bannerTextAr, bannerTextEn, copilotGuideAr, copilotGuideEn };
}

function buildScenarioACopilotGuideAr(): string {
  const smartSpec = getSmartModelSpec(loadSavedSmartModelId());
  return [
    UNRECOGNIZED_CABLE_BANNER_AR,
    '',
    `الخطوات العملية لتشغيل الكابل فوراً (${smartSpec.label}):`,
    '1. فعّل خيار OTG في إعدادات الهاتف (الإعدادات > إعدادات إضافية > اتصال OTG — في بعض هواتف Oppo / Xiaomi / Vivo / Realme يتوقف OTG تلقائياً إذا لم يُفعّل).',
    '2. تأكد أن وصلة الـ OTG وكابل الـ USB يدعمان نقل البيانات (Data Transfer) وليس الشحن فقط، وأن الطرف المربع موصول بمنفذ USB TO HOST في الأورج (وليس منفذ الفلاشة USB TO DEVICE).',
    '3. على أندرويد: عند سحب شريط الإشعارات، إن ظهر إشعار USB فاضغط عليه واختر وضع MIDI بدل Charging / File Transfer.',
    '4. إن بقي الكابل غير ظاهر: افصل الكابل 3 ثوانٍ وأعد توصيله بينما الأورج شغال بالكامل.',
    '',
    'أنا معك في كل خطوة — أخبرني بنوع هاتفك أو نوع الوصلة وسأرشدك فوراً!',
  ].join('\n');
}

function buildScenarioACopilotGuideEn(): string {
  const smartSpec = getSmartModelSpec(loadSavedSmartModelId());
  return [
    UNRECOGNIZED_CABLE_BANNER_EN,
    '',
    `Step-by-step fix (${smartSpec.label}):`,
    '1. Enable OTG in Phone Settings (Settings > Additional Settings > OTG Connection on Oppo/Xiaomi/Vivo/Realme).',
    '2. Make sure both adapter and USB cable support Data Transfer (not charge-only), plugged into rear USB TO HOST on the keyboard.',
    '3. On Android, open the USB notification and switch USB mode to MIDI.',
    '4. Unplug for 3 seconds and reconnect while the keyboard is powered on.',
  ].join('\n');
}

class MidiSentinelService {
  private initialized = false;
  private subscribers = new Set<AlertSubscriber>();
  private currentAlert: SentinelAlert | null = null;

  private cableProbeTimer: number | null = null;
  private responseWatchTimer: number | null = null;

  private baselineRxCount = 0;
  private txObservedWhileConnected = false;
  private lastConnectedSignature = '';
  private dismissedSignatures = new Set<string>();
  private dismissedCableAttempt = false;
  private wasConnectedBefore = false;

  private unsubMidiState: (() => void) | null = null;
  private unsubRx: (() => void) | null = null;
  private unsubActivity: (() => void) | null = null;
  private unsubBle: (() => void) | null = null;

  public startMonitoring(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    this.wasConnectedBefore = this.isAnyHardwareConnected();
    if (this.wasConnectedBefore) {
      this.armConnectedWatch(false);
    }

    // 1. Hardware USB Plug-In via WebUSB (where supported on Android Chrome/WebView/Desktop)
    try {
      const navUsb = (navigator as Navigator & { usb?: EventTarget }).usb;
      if (navUsb && typeof navUsb.addEventListener === 'function') {
        navUsb.addEventListener('connect', () => {
          this.handleCablePlugAttempt('webusb_connect');
        });
      }
    } catch {}

    // 2. Native Android / Capacitor custom USB attach hooks (if dispatched by native wrapper)
    const onNativeUsbAttach = () => this.handleCablePlugAttempt('native_usb_attach');
    window.addEventListener('native-midi-usb-attached', onNativeUsbAttach);
    window.addEventListener('usb-midi-attached', onNativeUsbAttach);

    // 3. Manual diagnostic check event (e.g., from voice assistant or diagnostics)
    window.addEventListener(TRIGGER_SENTINEL_CHECK_EVENT, () => {
      this.dismissedCableAttempt = false;
      this.dismissedSignatures.clear();
      this.evaluateImmediateOrStartProbe();
    });

    // 4. Voice/UI dismiss event
    window.addEventListener(DISMISS_SENTINEL_EVENT, () => {
      this.dismissCurrentAlert();
    });

    // 5. Subscribe to MidiEngine state changes (port connect/disconnect/init)
    this.unsubMidiState = midiEngine.subscribeState(() => {
      const nowConnected = this.isAnyHardwareConnected();
      if (nowConnected) {
        this.clearCableProbeTimer();
        // Clear Scenario A immediately once keyboard connects
        if (this.currentAlert?.scenario === 'unrecognized_cable') {
          this.setAlert(null);
        }
        const sig = this.getConnectionSignature();
        if (sig && sig !== this.lastConnectedSignature) {
          this.lastConnectedSignature = sig;
          this.wasConnectedBefore = true;
          this.armConnectedWatch(true);
        }
      } else {
        this.clearResponseWatchTimer();
        // If a cable was previously connected and just unplugged, or MIDI ports dropped to 0
        if (this.wasConnectedBefore) {
          this.wasConnectedBefore = false;
          this.lastConnectedSignature = '';
          if (this.currentAlert?.scenario === 'recognized_no_signal') {
            this.setAlert(null);
          }
          // Start 4s probe in case user swapped/replugged a cable or OTG dropped
          this.handleCablePlugAttempt('port_disconnect');
        }
      }
    });

    // 6. Subscribe to incoming MIDI RX — immediately clears Scenario B!
    this.unsubRx = midiEngine.subscribeRx((stats) => {
      if (stats.rxMessages > this.baselineRxCount) {
        this.clearResponseWatchTimer();
        if (this.currentAlert?.scenario === 'recognized_no_signal') {
          this.setAlert(null);
        }
      }
    });

    // 7. Subscribe to TX activity — detects user trying to play/command with unrecognized cable OR connected silent keyboard
    this.unsubActivity = midiEngine.subscribeActivity((dir) => {
      if (dir !== 'tx') return;
      if (!this.isAnyHardwareConnected()) {
        // User tried sending MIDI when no cable/BLE is recognized -> start 4s OTG/cable check if not already dismissed
        if (!this.dismissedCableAttempt && this.cableProbeTimer === null && !this.currentAlert) {
          this.handleCablePlugAttempt('tx_without_output');
        }
      } else {
        this.txObservedWhileConnected = true;
        // If connected with 0 RX and user has actively sent MIDI TX, ensure watch timer runs
        const rxNow = midiEngine.getRxStats().rxMessages;
        if (
          rxNow <= this.baselineRxCount &&
          this.responseWatchTimer === null &&
          !this.currentAlert &&
          !this.dismissedSignatures.has(this.getConnectionSignature())
        ) {
          this.armConnectedWatch(false);
        }
      }
    });

    // 8. Subscribe to BLE MIDI connections too
    this.unsubBle = bleMidiService.subscribeState(() => {
      if (this.isAnyHardwareConnected() && this.currentAlert?.scenario === 'unrecognized_cable') {
        this.clearCableProbeTimer();
        this.setAlert(null);
      }
    });
  }

  public stopMonitoring(): void {
    this.clearCableProbeTimer();
    this.clearResponseWatchTimer();
    this.unsubMidiState?.();
    this.unsubRx?.();
    this.unsubActivity?.();
    this.unsubBle?.();
    this.unsubMidiState = null;
    this.unsubRx = null;
    this.unsubActivity = null;
    this.unsubBle = null;
    this.initialized = false;
  }

  public subscribe(cb: AlertSubscriber): () => void {
    this.subscribers.add(cb);
    cb(this.currentAlert);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  public getCurrentAlert(): SentinelAlert | null {
    return this.currentAlert;
  }

  public dismissCurrentAlert(): void {
    if (this.currentAlert) {
      if (this.currentAlert.scenario === 'unrecognized_cable') {
        this.dismissedCableAttempt = true;
      } else {
        const sig = this.getConnectionSignature();
        if (sig) this.dismissedSignatures.add(sig);
      }
    }
    this.clearCableProbeTimer();
    this.clearResponseWatchTimer();
    this.setAlert(null);
  }

  /**
   * Public trigger for voice command ("افحص الكابل") or manual hardware plug-in verification
   */
  public evaluateImmediateOrStartProbe(): SentinelAlert | null {
    if (!this.isAnyHardwareConnected()) {
      this.triggerScenarioAAlert();
      return this.currentAlert;
    }
    const rxNow = midiEngine.getRxStats().rxMessages;
    const noInput = this.hasNoConnectedInputPort();
    const sysexBlocked = !midiEngine.isSysExEnabled() && !bleMidiService.isConnected();
    if (rxNow <= this.baselineRxCount && (noInput || sysexBlocked || this.txObservedWhileConnected || rxNow === 0)) {
      this.triggerScenarioBAlert();
      return this.currentAlert;
    }
    return null;
  }

  public handleCablePlugAttempt(_reason: string): void {
    if (typeof window === 'undefined') return;
    if (this.isAnyHardwareConnected()) {
      this.clearCableProbeTimer();
      return;
    }
    if (this.dismissedCableAttempt && _reason !== 'webusb_connect' && _reason !== 'native_usb_attach') {
      return;
    }
    // Reset dismissal if the OS explicitly reported a brand-new hardware USB attach event
    if (_reason === 'webusb_connect' || _reason === 'native_usb_attach') {
      this.dismissedCableAttempt = false;
    }

    this.clearCableProbeTimer();
    this.cableProbeTimer = window.setTimeout(() => {
      this.cableProbeTimer = null;
      if (!this.isAnyHardwareConnected() && !this.dismissedCableAttempt) {
        this.triggerScenarioAAlert();
      }
    }, 4000);
  }

  private isAnyHardwareConnected(): boolean {
    return midiEngine.hasConnectedOutput() || bleMidiService.isConnected();
  }

  private getConnectionSignature(): string {
    const outName = midiEngine.getSelectedOutputName() || bleMidiService.getDeviceName() || '';
    const outId = midiEngine.getSelectedOutputId() || '';
    return `${outId}::${outName}`.trim();
  }

  private hasNoConnectedInputPort(): boolean {
    if (bleMidiService.isConnected()) return false;
    const inputs = midiEngine.getInputs();
    if (!inputs || inputs.length === 0) return true;
    return !inputs.some((i) => i.state === 'connected');
  }

  private armConnectedWatch(isFreshConnection: boolean): void {
    if (typeof window === 'undefined') return;
    this.clearResponseWatchTimer();

    if (isFreshConnection) {
      this.baselineRxCount = midiEngine.getRxStats().rxMessages;
      this.txObservedWhileConnected = false;
    }

    const sig = this.getConnectionSignature();
    if (sig && this.dismissedSignatures.has(sig)) return;

    // Give keyboard + user 4.5s after plug-in or TX to exchange MIDI response/SysEx
    this.responseWatchTimer = window.setTimeout(() => {
      this.responseWatchTimer = null;
      if (!this.isAnyHardwareConnected()) return;
      const currentSig = this.getConnectionSignature();
      if (currentSig && this.dismissedSignatures.has(currentSig)) return;

      const rxNow = midiEngine.getRxStats().rxMessages;
      if (rxNow > this.baselineRxCount) {
        // Real MIDI IN traffic arrived -> keyboard is communicating properly
        return;
      }

      const sysexBlocked = !midiEngine.isSysExEnabled() && !bleMidiService.isConnected();
      const noInput = this.hasNoConnectedInputPort();
      // Trigger Scenario B if SysEx is blocked, MIDI Input is missing, or user sent TX with zero RX reply
      if (sysexBlocked || noInput || this.txObservedWhileConnected || isFreshConnection) {
        this.triggerScenarioBAlert();
      }
    }, 4500);
  }

  private triggerScenarioAAlert(): void {
    const alert: SentinelAlert = {
      id: `sentinel_cable_${Date.now()}`,
      scenario: 'unrecognized_cable',
      keyboardFamily: 'generic',
      deviceName: 'USB / OTG MIDI',
      bannerTextAr: UNRECOGNIZED_CABLE_BANNER_AR,
      bannerTextEn: UNRECOGNIZED_CABLE_BANNER_EN,
      actionHintAr: 'اضغط هنا للإرشاد الفوري خطوة بخطوة',
      actionHintEn: 'Tap for step-by-step guidance',
      copilotGuideAr: buildScenarioACopilotGuideAr(),
      copilotGuideEn: buildScenarioACopilotGuideEn(),
      createdAt: Date.now(),
    };
    this.setAlert(alert);
  }

  private triggerScenarioBAlert(): void {
    const deviceName =
      midiEngine.getSelectedOutputName() || bleMidiService.getDeviceName() || 'MIDI Keyboard';
    const family = detectKeyboardFamily(deviceName);
    const sysexBlocked = !midiEngine.isSysExEnabled() && !bleMidiService.isConnected();
    const noInput = this.hasNoConnectedInputPort();
    const texts = buildScenarioBTexts(family, deviceName, sysexBlocked, noInput);

    const alert: SentinelAlert = {
      id: `sentinel_kbd_${Date.now()}`,
      scenario: 'recognized_no_signal',
      keyboardFamily: family,
      deviceName,
      bannerTextAr: texts.bannerTextAr,
      bannerTextEn: texts.bannerTextEn,
      actionHintAr: 'اضغط لفتح الطبيب الذكي ومتابعة الإعدادات',
      actionHintEn: 'Tap to open guided setup in AI Copilot',
      copilotGuideAr: texts.copilotGuideAr,
      copilotGuideEn: texts.copilotGuideEn,
      createdAt: Date.now(),
    };
    this.setAlert(alert);
  }

  private clearCableProbeTimer(): void {
    if (this.cableProbeTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.cableProbeTimer);
      this.cableProbeTimer = null;
    }
  }

  private clearResponseWatchTimer(): void {
    if (this.responseWatchTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.responseWatchTimer);
      this.responseWatchTimer = null;
    }
  }

  private setAlert(next: SentinelAlert | null): void {
    this.currentAlert = next;
    this.subscribers.forEach((cb) => {
      try {
        cb(next);
      } catch {}
    });
  }
}

export const midiSentinelService = new MidiSentinelService();
