const linkedProfiles = require('./shared/linked-profiles.cjs');
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Alert, FlatList, Image, Modal, Pressable, SafeAreaView, ScrollView, Share,
  StatusBar, StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import {loadAccounts, saveAccounts} from './account-storage';
import {syncForegroundSessions} from './foreground-service';
import {openExternalUrl, openMicrosoftSignIn} from './external-links';
import nodejs from 'nodejs-mobile-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
// Version shown in the header comes from package.json so it can't go stale.
const APP_VERSION: string = require('./package.json').version;
const {maskNames, addRecent} = require('./mobile-ui-logic.cjs');
const {graphCards} = require('./macro-graph-view.cjs');
const {loadMacroLibrary, saveMacroLibrary, syncMacroLibrary, toggleMacro, storeGraph} = require('./macro-library.cjs');

type ProxyConfig = {enabled: boolean; type: 'socks5' | 'http'; host: string; port: string; username: string; password: string};
type Account = {
  linkGroup?: {id: string; name: string; categories: string[]; excluded: string[]} | null;
  id: string; username: string; minecraftName?: string; host: string; port: string; version: string; skinUrl?: string;
  antiAfk: boolean; antiAfkInterval: string; antiAfkChatEnabled: boolean; antiAfkChatMessage: string; antiAfkChatIntervalSec: string; autoReconnect: boolean; autoReconnectDelay: string;
  autoOminousBottle: boolean; autoOminousOrder: 'highest' | 'lowest'; autoOminousCooldown: string; autoGoldenApple: boolean; autoGoldenAppleHealth: string; autoGoldenApplePreference: 'normal' | 'enchanted';
  autoArmor: boolean; autoArmorThreshold: string;
  lowHealthDisconnect: boolean; lowHealthThreshold: string; armorDisconnect: boolean; armorDisconnectThreshold: string; totemDisconnect: boolean; safetyDisconnectNotify: boolean; lowHealthCooldownMinutes: string;
  autoReconnectMaxAttempts: string; connectOnStartup: boolean; joinMessage: string;
  serverChangeMessage: string; messageDelay: string; autoDepositToChest: boolean;
  autoDepositRange: string; autoDepositMode: 'immediate' | 'interval' | 'inventoryFull' | 'intervalOrFull';
  autoDepositInterval: string; autoDepositFullThreshold: string; serverChangeRetryMinutes: string; proxy: ProxyConfig;
  autoEat?: boolean; autoEatThreshold?: number; lowHealthTotem?: boolean;
  scheduleEnabled?: boolean; scheduleStart?: string; scheduleEnd?: string; scheduleDays?: number[];
};
type ChatClick = {action: 'open_url' | 'run_command' | 'suggest_command' | 'copy_to_clipboard'; value: string};
type Segment = {text: string; color?: string; bold?: boolean; italic?: boolean; underlined?: boolean; strikethrough?: boolean; hover?: string; click?: ChatClick};
type ChatSuggestion = {value: string; label: string; tooltip?: string; source: 'server' | 'player'};
type Log = {id: string; kind: string; message: string; at: number; segments?: Segment[]};
type Item = {slot: number; name?: string; displayName: string; count: number; resourceIcon?: string; resourceModel?: string};
type ResourceGlyph = {image?: string; sourceX?: number; sourceY?: number; sourceWidth?: number; sourceHeight?: number; imageWidth?: number; imageHeight?: number; renderHeight?: number; ascent?: number; advance?: number};
type ServerMenu = {open: boolean; title: string; size: number; slots: Item[]; resourceTitle?: {text: string; glyphs: ResourceGlyph[]}};
type Hud = {scoreboard: null | {title: Segment[]; lines: {text: Segment[]; score: number}[]}; effects: {label: string; countdown: string}[]; bossBars: {id: string; title: Segment[]; health: number; color: string; divisions: number}[]};
type Telemetry = {safetyStatus?: string | null; hud?: Hud;health: number; food: number; position: null | {x: number; y: number; z: number}; dimension: string; nearestChest?: null | {type: string; x: number; y: number; z: number; distance: number}; inventory: Item[]};
type Session = {status: string; detail: string; logs: Log[]; telemetry?: Telemetry; serverWindow?: ServerMenu | null};

const SUPPORTED_GAME_VERSIONS = ['1.21.11', '1.21.9', '1.21.8', '1.21.6', '1.21.5', '1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.2', '1.20.1', '1.20', '1.19.4', '1.19.3', '1.19.2', '1.19', '1.18.2', '1.17.1', '1.16.5', '1.15.2', '1.14.4', '1.13.2', '1.12.2', '1.11.2', '1.10.2', '1.9.4', '1.8.8'];
const EMPTY_PROXY: ProxyConfig = {enabled: false, type: 'socks5', host: '', port: '1080', username: '', password: ''};
const blankAccount = (): Account => ({
  id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, username: '', host: '', port: '25565', version: '',
  antiAfk: true, antiAfkInterval: '45', antiAfkChatEnabled: false, antiAfkChatMessage: '', antiAfkChatIntervalSec: '300', autoReconnect: true, autoReconnectDelay: '5', autoReconnectMaxAttempts: '0',
  autoOminousBottle: false, autoOminousOrder: 'highest', autoOminousCooldown: '0', autoGoldenApple: false, autoGoldenAppleHealth: '10', autoGoldenApplePreference: 'normal',
  autoArmor: false, autoArmorThreshold: '5',
  lowHealthDisconnect: false, lowHealthThreshold: '6', armorDisconnect: false, armorDisconnectThreshold: '5', totemDisconnect: false, safetyDisconnectNotify: false, lowHealthCooldownMinutes: '10',
  connectOnStartup: false, joinMessage: '', serverChangeMessage: '', messageDelay: '6',
  autoDepositToChest: false, autoDepositRange: '5', autoDepositMode: 'immediate', autoDepositInterval: '300',
  autoDepositFullThreshold: '0', serverChangeRetryMinutes: '30', proxy: {...EMPTY_PROXY},
  scheduleStart: '00:00', scheduleEnd: '00:00',
});

const normalizeAccount = (account: Partial<Account> & {autoOminousAmplifier?: string | number}): Account => ({
  ...blankAccount(), ...account,
  port: String(account.port ?? '25565'),
  version: String(account.version ?? ''),
  antiAfkInterval: String(account.antiAfkInterval ?? '45'),
  autoReconnectDelay: String(account.autoReconnectDelay ?? '5'),
  autoReconnectMaxAttempts: String(account.autoReconnectMaxAttempts ?? '0'),
  antiAfkChatEnabled: account.antiAfkChatEnabled === true,
  antiAfkChatIntervalSec: String(Math.max(10, Math.min(Math.round(Number(account.antiAfkChatIntervalSec) || 300), 86400))),
  autoOminousBottle: account.autoOminousBottle === true, autoOminousOrder: account.autoOminousOrder === 'lowest' || (account.autoOminousOrder == null && account.autoOminousAmplifier != null && Number(account.autoOminousAmplifier) < 4) ? 'lowest' : 'highest', autoOminousCooldown: String(Math.max(0, Math.min(86400, Number(account.autoOminousCooldown ?? 0) || 0))),
  autoGoldenApple: account.autoGoldenApple === true, autoGoldenAppleHealth: String(Math.max(1, Math.min(20, Number(account.autoGoldenAppleHealth ?? 10) || 1))), autoGoldenApplePreference: account.autoGoldenApplePreference === 'enchanted' ? 'enchanted' : 'normal',
  lowHealthDisconnect: account.lowHealthDisconnect === true, lowHealthThreshold: String(Math.max(0, Math.min(20, Number(account.lowHealthThreshold ?? 6) || 0))),
  armorDisconnect: account.armorDisconnect === true, armorDisconnectThreshold: String(Math.max(0, Math.min(100, Number(account.armorDisconnectThreshold ?? 5) || 0))),
  totemDisconnect: account.totemDisconnect === true, safetyDisconnectNotify: account.safetyDisconnectNotify === true, lowHealthCooldownMinutes: String(Math.max(1, Math.min(1440, Number(account.lowHealthCooldownMinutes ?? 10) || 1))),
  autoArmor: account.autoArmor === true,
  autoArmorThreshold: String(Math.max(0, Math.min(100, Number(account.autoArmorThreshold ?? 5) || 0))),
  autoDepositToChest: account.autoDepositToChest === true,
  autoDepositRange: String(Math.max(1, Math.min(Math.round(Number(account.autoDepositRange) || 5), 16))),
  autoDepositMode: ['immediate', 'interval', 'inventoryFull', 'intervalOrFull'].includes(account.autoDepositMode as string) ? account.autoDepositMode! : 'immediate',
  autoDepositInterval: String(Math.max(1, Math.min(Math.round(Number(account.autoDepositInterval) || 300), 86400))),
  autoDepositFullThreshold: String(Math.max(0, Math.min(Math.round(Number(account.autoDepositFullThreshold) || 0), 35))),
  serverChangeRetryMinutes: String(Math.max(0, Math.min(Math.round(Number(account.serverChangeRetryMinutes ?? 30) || 0), 1440))),
  proxy: {...EMPTY_PROXY, ...(account.proxy || {})},
});

let engineStarted = false;
let requestSequence = 0;
const pending = new Map<number, {resolve: (value: any) => void; reject: (error: Error) => void}>();

function engineCommand<T = void>(command: Record<string, unknown>): Promise<T> {
  const requestId = ++requestSequence;
  return new Promise<T>((resolve, reject) => {
    pending.set(requestId, {resolve, reject});
    nodejs.channel.post('engine-command', {requestId, ...command});
    setTimeout(() => {
      if (!pending.has(requestId)) return;
      pending.delete(requestId);
      reject(new Error('The on-device engine did not respond.'));
    }, 10000);
  });
}

// One console line. Memoized so a new message re-renders only the new row, not all 500;
// rows re-render when streamer mode or the account list (used for masking) changes.
const LogRow = React.memo(function LogRow({item, streamerMode, accounts, onChatClick}: {item: Log; streamerMode: boolean; accounts: Account[]; onChatClick: (click?: ChatClick) => void}) {
  return <View style={styles.logLine}><Text style={styles.time}>{new Date(item.at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}</Text>
    <Text style={[styles.logText, item.kind === 'error' && styles.error, item.kind === 'sent' && styles.sent]}>{!streamerMode && item.segments?.length ? item.segments.map((segment, i) => <Text key={i} accessibilityRole={segment.click ? 'link' : undefined} onPress={segment.click ? () => onChatClick(segment.click) : undefined} onLongPress={segment.click ? () => Share.share({message: segment.click!.value}) : undefined} style={{color: segment.color, fontWeight: segment.bold ? '800' : undefined, fontStyle: segment.italic ? 'italic' : undefined, textDecorationLine: segment.click || segment.underlined ? 'underline' : segment.strikethrough ? 'line-through' : undefined}}>{segment.text}</Text>) : maskNames(item.message, accounts, streamerMode) as string}</Text>
  </View>;
});

function App(): React.JSX.Element {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [sessions, setSessions] = useState<Record<string, Session>>({});
  const [engineReady, setEngineReady] = useState(false);
  const [macros, setMacros] = useState<any[]>([]);
  const [macrosLoaded, setMacrosLoaded] = useState(false);
  useEffect(() => {
    loadMacroLibrary(AsyncStorage).then((saved: any[]) => { setMacros(saved); setMacrosLoaded(true); })
      .catch(() => Alert.alert('Storage error', 'Saved macros could not be loaded.'));
  }, []);
  useEffect(() => {
    if (!engineReady || !macrosLoaded) return;
    syncMacroLibrary(engineCommand, macros)
      .catch((error: Error) => Alert.alert('Macros', error.message));
  }, [engineReady, macrosLoaded, macros]);
  const changeMacros = async (next: any[]) => { await saveMacroLibrary(AsyncStorage, next); setMacros(next); };
  const [upcomingRuns, setUpcomingRuns] = useState<{kind: string; at: number}[]>([]);
  const [editing, setEditing] = useState<Account | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const [chat, setChat] = useState('');
  const [recent, setRecent] = useState<Record<string, string[]>>({});
  const [recentOpen, setRecentOpen] = useState(false);
  const [streamerMode, setStreamerMode] = useState(false);
  const mask = (text: string) => maskNames(text, accounts, streamerMode) as string;
  useEffect(() => { AsyncStorage.getItem('afkdesk.mobile.streamerMode').then(value => setStreamerMode(value === 'true')).catch(() => Alert.alert('Storage error', 'Privacy setting could not be loaded.')); }, []);
  const changeStreamerMode = (value: boolean) => { setStreamerMode(value); AsyncStorage.setItem('afkdesk.mobile.streamerMode', String(value)).catch(() => Alert.alert('Storage error', 'Privacy setting could not be saved.')); };
  const [chatSuggestions, setChatSuggestions] = useState<ChatSuggestion[]>([]);
  const [followLatest, setFollowLatest] = useState(true);
  const [loginCode, setLoginCode] = useState<{code: string; verificationUri?: string} | null>(null);
  const accountsRef = useRef(accounts);
  const streamerModeRef = useRef(streamerMode);
  streamerModeRef.current = streamerMode;
  const logListRef = useRef<ScrollView>(null);
  const completionRequest = useRef(0);
  accountsRef.current = accounts;

  useEffect(() => {
    syncForegroundSessions(sessions).catch(error => Alert.alert('Background service', error.message));
  }, [sessions]);

  const selected = accounts.find(account => account.id === selectedId) || accounts[0];
  const session = selected ? sessions[selected.id] || {status: 'offline', detail: 'Not connected', logs: []} : undefined;

  useEffect(() => {
    if (!engineReady || !selected?.id) { setUpcomingRuns([]); return; }
    let active = true;
    const refresh = () => engineCommand<{kind: string; at: number}[]>({action: 'getUpcomingRuns', accountId: selected.id}).then(runs => { if (active) setUpcomingRuns(runs); }).catch(() => { if (active) setUpcomingRuns([]); });
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => { active = false; clearInterval(timer); };
  }, [engineReady, selected?.id]);

  const updateSession = useCallback((id: string, updater: (old: Session) => Session) => {
    setSessions(old => ({...old, [id]: updater(old[id] || {status: 'offline', detail: 'Not connected', logs: []})}));
  }, []);

  useEffect(() => {
    loadAccounts<Account>().then(saved => {
      const restored = saved.map(normalizeAccount);
      setAccounts(restored);
      if (restored[0]) setSelectedId(restored[0].id);
      setAccountsLoaded(true);
    }).catch(() => Alert.alert('Storage error', 'Saved accounts could not be loaded.'));
  }, []);

  useEffect(() => {
    const onReady = () => setEngineReady(true);
    const onReply = ({requestId, ok, value, error}: any) => {
      const waiter = pending.get(requestId);
      if (!waiter) return;
      pending.delete(requestId);
      ok ? waiter.resolve(value) : waiter.reject(new Error(error));
    };
    const onEvent = ({type, accountId, payload}: any) => {
      if (type === 'status') updateSession(accountId, old => ({...old, status: payload.status, detail: payload.detail, ...(!['online', 'connected'].includes(payload.status) ? {serverWindow: null} : {})}));
      if (type === 'log') updateSession(accountId, old => ({...old, logs: [...old.logs.slice(-499), {...payload, id: `${payload.at}-${Math.random()}`}]}));
      if (type === 'telemetry') updateSession(accountId, old => ({...old, telemetry: payload}));
      if (type === 'window') updateSession(accountId, old => ({...old, serverWindow: payload.open ? payload : null}));
      if (type === 'safety-disconnect' && payload.notify) Alert.alert('Safety disconnect', `Disconnected: ${['low health', 'low armor durability', 'totems exhausted'].includes(payload.reason) ? payload.reason : 'safety protection'}.`);
      if (type === 'login-code') setLoginCode(payload);
      if (type === 'macro-notify') Alert.alert('Macro', maskNames(payload.message, accountsRef.current, streamerModeRef.current));
      if (type === 'identity') {
        setAccounts(old => old.map(item => item.id === accountId ? {...item, minecraftName: payload.username || item.minecraftName, skinUrl: payload.skinUrl || item.skinUrl} : item));
      }
    };
    const subscriptions = [
      nodejs.channel.addListener('engine-ready', onReady),
      nodejs.channel.addListener('engine-reply', onReply),
      nodejs.channel.addListener('engine-event', onEvent),
    ] as unknown as {remove: () => void}[];
    if (!engineStarted) {
      engineStarted = true;
      nodejs.start('main.js');
    }
    return () => subscriptions.forEach(subscription => subscription.remove());
  }, [updateSession]);

  useEffect(() => {
    if (!accountsLoaded) return;
    saveAccounts(accounts)
      .catch(() => Alert.alert('Storage error', 'Account changes could not be saved. Please try again before closing the app.'));
  }, [accounts, accountsLoaded]);

  const autoConnected = useRef(false);
  useEffect(() => {
    if (!engineReady || autoConnected.current || !accounts.length) return;
    autoConnected.current = true;
    accounts.filter(account => account.connectOnStartup).forEach(account => {
      engineCommand({action: 'connect', account}).catch(error => Alert.alert('Auto-connect failed', error.message));
    });
  }, [accounts, engineReady]);

  useEffect(() => {
    setFollowLatest(true);
    setChatSuggestions([]);
    setRecentOpen(false);
  }, [selectedId]);

  useEffect(() => {
    const request = ++completionRequest.current;
    if (!selected || !chat || !['online', 'connected'].includes(session?.status || '')) {
      setChatSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      engineCommand<ChatSuggestion[]>({action: 'complete-chat', accountId: selected.id, value: chat})
        .then(matches => { if (request === completionRequest.current) setChatSuggestions((matches || []).slice(0, 20)); })
        .catch(() => { if (request === completionRequest.current) setChatSuggestions([]); });
    }, 180);
    return () => clearTimeout(timer);
  }, [chat, selected, session?.status]);

  useEffect(() => {
    if (!followLatest) return;
    requestAnimationFrame(() => logListRef.current?.scrollToEnd({animated: true}));
  }, [followLatest, selectedId, session?.logs.length]);

  const saveAccount = (input: Account) => {
    if (!accountsLoaded) {
      Alert.alert('Storage unavailable', 'Saved accounts have not been loaded. Wait for loading to finish, or restart the app if a storage error was shown. Existing data has been preserved.');
      return;
    }
    const account = normalizeAccount(input);
    if (!account.username.trim() || !account.host.trim()) {
      Alert.alert('Missing details', 'Enter an account label/email and server address.');
      return;
    }
    const previous = accountsRef.current;
    const next: Account[] = linkedProfiles.apply(previous, account);
    setAccounts(next);
    for (const updated of next) {
      const existing = previous.find(item => item.id === updated.id);
      if (!existing || JSON.stringify(existing) === JSON.stringify(updated)) continue;
      if (existing.autoDepositToChest !== updated.autoDepositToChest || existing.autoDepositRange !== updated.autoDepositRange || existing.autoDepositMode !== updated.autoDepositMode || existing.autoDepositInterval !== updated.autoDepositInterval || existing.autoDepositFullThreshold !== updated.autoDepositFullThreshold) {
        engineCommand({action: 'set-auto-deposit', accountId: updated.id, enabled: updated.autoDepositToChest, range: Number(updated.autoDepositRange), config: updated}).catch(error => Alert.alert('Auto-deposit update failed', error.message));
      }
      engineCommand({action: 'update-account-config', account: updated}).catch(error => Alert.alert('Account update failed', error.message));
    }
    setSelectedId(account.id);
    setEditing(null);
  };

  const connect = async () => {
    if (!selected) return;
    try { await engineCommand({action: 'connect', account: selected}); }
    catch (error: any) { Alert.alert('Connection error', error.message); }
  };
  const disconnect = async () => {
    if (!selected) return;
    try { await engineCommand({action: 'disconnect', accountId: selected.id}); }
    catch (error: any) { Alert.alert('Disconnect error', error.message); }
  };
  const sendChat = async () => {
    const value = chat.trim();
    if (!selected || !value) return;
    setChat('');
    setChatSuggestions([]);
    try { await engineCommand({action: 'chat', accountId: selected.id, value}); setRecent(old => ({...old, [selected.id]: addRecent(old[selected.id] || [], value)})); }
    catch (error: any) { Alert.alert('Cannot send', error.message); }
  };
  const action = (name: string, value?: string) => selected && engineCommand({action: name, accountId: selected.id, value}).catch((error: Error) => Alert.alert('Control unavailable', error.message));
  const toggleAutoDeposit = async (enabled: boolean) => {
    if (!selected) return;
    const previous = accountsRef.current;
    const next: Account[] = linkedProfiles.apply(previous, {...selected, autoDepositToChest: enabled});
    setAccounts(next);
    try {
      for (const account of next) {
        if (previous.find(item => item.id === account.id)?.autoDepositToChest === account.autoDepositToChest) continue;
        await engineCommand({action: 'set-auto-deposit', accountId: account.id, enabled: account.autoDepositToChest, range: Number(account.autoDepositRange), config: account});
      }
    } catch (error: any) {
      Alert.alert('Auto-deposit update failed', error.message);
    }
  };
  const chatClickRef = useRef<(click?: ChatClick) => void>(() => {});
  const onChatClick = useCallback((click?: ChatClick) => chatClickRef.current(click), []);
  const activateChatClick = async (click?: ChatClick) => {
    if (!selected || !click?.value) return;
    if (click.action === 'suggest_command') {
      setChat(click.value);
      return;
    }
    // Commands and links in chat come from the server: show exactly what a tap does first.
    if (click.action === 'run_command') {
      const value = click.value;
      Alert.alert('Run this command?', value, [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Run', onPress: () => {
          engineCommand({action: 'chat', accountId: selected.id, value})
            .catch((error: any) => Alert.alert('Command failed', error.message));
        }},
      ]);
      return;
    }
    if (click.action === 'open_url') {
      const url = click.value;
      Alert.alert('Open this link?', url, [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Open', onPress: () => { openExternalUrl(url); }},
      ]);
      return;
    }
    await Share.share({message: click.value});
  };
  chatClickRef.current = activateChatClick;
  const dropItem = (item: Item) => {
    if (!selected) return;
    Alert.alert('Drop this stack?', `${item.count} × ${item.displayName} will be dropped on the ground.`, [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Drop', style: 'destructive', onPress: () => {
        engineCommand({action: 'drop-stack', accountId: selected.id, slot: item.slot})
          .catch((error: Error) => Alert.alert('Drop failed', error.message));
      }},
    ]);
  };
  const reorder = (id: string, delta: number) => setAccounts(old => {
    const index = old.findIndex(item => item.id === id);
    const next = index + delta;
    if (index < 0 || next < 0 || next >= old.length) return old;
    const result = [...old];
    [result[index], result[next]] = [result[next], result[index]];
    return result;
  });

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle="light-content" backgroundColor="#090c10" />
    <View style={styles.header}>
      <View><Text style={styles.brand}>AFK Desk {APP_VERSION}</Text><Text style={styles.muted}>{engineReady ? 'On-device Minecraft client' : 'Starting engine…'}</Text></View>
      <Pressable style={styles.smallButton} onPress={() => setSettingsOpen(true)}><Text style={styles.buttonText}>Settings</Text></Pressable>
    </View>

    <View style={styles.accountStrip}>
      <FlatList horizontal data={accounts} keyExtractor={item => item.id} contentContainerStyle={styles.accountStripContent}
        renderItem={({item, index}) => <View style={[styles.accountCard, item.id === selected?.id && styles.accountCardSelected]}>
          <Pressable style={styles.accountSelect} onPress={() => setSelectedId(item.id)}>
            {!streamerMode && item.skinUrl ? <Image source={{uri: item.skinUrl}} style={styles.avatar} /> : <View style={styles.avatarFallback}><Text style={styles.avatarLetter}>{streamerMode ? '•' : item.username.slice(0, 1).toUpperCase()}</Text></View>}
            <View style={styles.accountCopy}><Text numberOfLines={1} style={styles.accountName}>{streamerMode ? `Account ${index + 1}` : item.minecraftName || item.username}</Text><Text numberOfLines={1} style={styles.muted}>{mask(item.host)}</Text></View>
            <View style={[styles.dot, (sessions[item.id]?.status === 'online') && styles.dotOnline]} />
          </Pressable>
          <View style={styles.orderRow}>
            <Pressable disabled={index === 0} onPress={() => reorder(item.id, -1)}><Text style={styles.order}>‹</Text></Pressable>
            <Pressable disabled={index === accounts.length - 1} onPress={() => reorder(item.id, 1)}><Text style={styles.order}>›</Text></Pressable>
          </View>
        </View>} />
      <Pressable style={styles.addCard} onPress={() => setEditing(blankAccount())}><Text style={styles.addText}>＋</Text></Pressable>
    </View>

    {!selected ? <View style={styles.empty}><Text style={styles.title}>Add your first account</Text><Text style={styles.muted}>Microsoft sign-in opens in your browser and returns here.</Text><Pressable style={styles.primary} onPress={() => setEditing(blankAccount())}><Text style={styles.primaryText}>Add account</Text></Pressable></View> :
    <ScrollView style={styles.page} contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
      <View style={styles.titleRow}><View style={styles.flex}><Text style={styles.title}>{streamerMode ? `Account ${accounts.findIndex(item => item.id === selected.id) + 1}` : selected.minecraftName || selected.username}</Text><Text style={styles.status}>{session?.status} · {mask(session?.detail || '')}</Text></View>
        <Pressable style={styles.smallButton} onPress={() => setEditing({...selected, proxy: {...selected.proxy}})}><Text style={styles.buttonText}>Edit</Text></Pressable>
        {session?.status === 'offline' ? <Pressable style={styles.primarySmall} onPress={connect}><Text style={styles.primaryText}>Connect</Text></Pressable> : <Pressable style={styles.dangerSmall} onPress={disconnect}><Text style={styles.dangerText}>Disconnect</Text></Pressable>}
      </View>

      <View style={styles.console}>
        <View style={styles.panelHeader}><Text style={styles.panelTitle}>Console</Text><View style={styles.consoleHeaderActions}>{!followLatest && <Pressable style={styles.followButton} onPress={() => setFollowLatest(true)}><Text style={styles.link}>Follow latest</Text></Pressable>}<Text style={styles.muted}>{mask(selected.host)}:{selected.port}</Text></View></View>
        <ScrollView ref={logListRef} style={styles.logList} nestedScrollEnabled
          onContentSizeChange={() => { if (followLatest) logListRef.current?.scrollToEnd({animated: false}); }}
          onScroll={({nativeEvent}) => {
            const distance = nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height - nativeEvent.contentOffset.y;
            setFollowLatest(distance < 32);
          }} scrollEventThrottle={80}>
          {/* A plain ScrollView on purpose: follow-latest broke inside the page ScrollView with a FlatList (19f72e6). Rows are memoized instead. */}
          {session?.logs.length ? session.logs.map(item => <LogRow key={item.id} item={item} streamerMode={streamerMode} accounts={accounts} onChatClick={onChatClick} />) : <Text style={styles.emptyLog}>Messages will appear here.</Text>}
        </ScrollView>
        {chatSuggestions.length > 0 && <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chatSuggestions}>{chatSuggestions.map((suggestion, index) => <Pressable key={`${suggestion.value}-${index}`} style={styles.chatSuggestion} onPress={() => {setChat(suggestion.value); setChatSuggestions([]);}}><Text numberOfLines={1} style={styles.chatSuggestionText}>{suggestion.label || suggestion.value}</Text>{Boolean(suggestion.tooltip) && <Text numberOfLines={1} style={styles.muted}>{suggestion.tooltip}</Text>}</Pressable>)}</ScrollView>}
        {recentOpen && <ScrollView style={{maxHeight: 150}} keyboardShouldPersistTaps="handled">{(recent[selected.id] || []).length ? (recent[selected.id] || []).map(message => <Pressable key={message} style={styles.chatSuggestion} onPress={() => { setChat(message); setRecentOpen(false); }}><Text numberOfLines={1} style={styles.chatSuggestionText}>{mask(message)}</Text></Pressable>) : <Text style={styles.emptyLog}>No recent messages.</Text>}</ScrollView>}
        <View style={styles.chatRow}><Pressable accessibilityLabel="Recent messages" style={styles.send} onPress={() => setRecentOpen(!recentOpen)}><Text style={styles.buttonText}>Recent</Text></Pressable><TextInput value={chat} onChangeText={setChat} onSubmitEditing={sendChat} placeholder="Message or /command" placeholderTextColor="#626d7b" style={styles.chatInput} /><Pressable style={styles.send} onPress={sendChat}><Text style={styles.buttonText}>Send</Text></Pressable></View>
      </View>

      <View style={styles.statsRow}>
        <Stat label="Safety status" value={mask(session?.telemetry?.safetyStatus || '—')} wide />
        <Stat label="HP" value={`${session?.telemetry?.health ?? '—'} / 20`} />
        <Stat label="Food" value={`${session?.telemetry?.food ?? '—'} / 20`} />
        <Stat label="Coordinates" value={session?.telemetry?.position ? `${session.telemetry.position.x}, ${session.telemetry.position.y}, ${session.telemetry.position.z}` : '—'} wide />
        <Stat label="Nearest container" value={session?.telemetry?.nearestChest ? `${session.telemetry.nearestChest.type.replace(/_/g, ' ')} · ${session.telemetry.nearestChest.x}, ${session.telemetry.nearestChest.y}, ${session.telemetry.nearestChest.z} · ${session.telemetry.nearestChest.distance} blocks` : `No visible container within ${selected.autoDepositRange || '5'} blocks`} wide />
      </View>
      <View style={styles.panel}><Text style={styles.panelTitle}>Next runs</Text>{upcomingRuns.length ? upcomingRuns.map((run, index) => <Text key={`${run.kind}-${run.at}-${index}`} style={styles.muted}>{run.kind} · {new Date(run.at).toLocaleTimeString()}</Text>) : <Text style={styles.muted}>No scheduled runs.</Text>}</View>
      <View style={styles.panel}><Text style={styles.panelTitle}>Accounts status</Text>{accounts.map((account, index) => { const current = sessions[account.id]; const position = current?.telemetry?.position; return <View key={account.id} style={styles.item}><Text style={styles.itemName}>{streamerMode ? `Account ${index + 1}` : account.minecraftName || account.username}</Text><Text style={styles.muted}>{mask(account.host)} · {current?.status || 'offline'} · HP {current?.telemetry?.health ?? '—'} · Food {current?.telemetry?.food ?? '—'} · {position ? `${position.x}, ${position.y}, ${position.z}` : '—'}</Text></View>; })}</View>

      <View style={styles.panel}><View style={styles.panelHeader}><Text style={styles.panelTitle}>Movement</Text><Text style={styles.muted}>Quick taps</Text></View>
        <View style={styles.moveGrid}><View /><Move label="W" onPress={() => action('move', 'forward')} /><View /><Move label="A" onPress={() => action('move', 'left')} /><Move label="S" onPress={() => action('move', 'back')} /><Move label="D" onPress={() => action('move', 'right')} /></View>
        <View style={styles.moveActions}><Move label="Jump" onPress={() => action('move', 'jump')} /><Move label="Look left" onPress={() => action('look', 'left')} /><Move label="Look right" onPress={() => action('look', 'right')} /></View>
      </View>

      <View style={styles.panel}><Text style={styles.panelTitle}>Game HUD</Text>
        {session?.telemetry?.hud?.bossBars.map((bar, i) => <View key={bar.id || i} style={{marginTop: 6}}><HudText parts={bar.title} mask={mask} masked={streamerMode} /><View style={{height: 6, backgroundColor: '#222'}}><View style={{height: 6, width: `${bar.health * 100}%`, backgroundColor: ({pink:'#ff80b5', blue:'#5555ff', red:'#ff5555', green:'#55cc55', yellow:'#eeee55', purple:'#aa55cc', white:'#eeeeee'} as Record<string, string>)[bar.color]}} />{Array.from({length: Math.max(0, bar.divisions - 1)}, (_, j) => <View key={j} style={{position:'absolute', left:`${(j + 1) * 100 / bar.divisions}%`, width:1, height:6, backgroundColor:'#222'}} />)}</View></View>)}
        {session?.telemetry?.hud?.scoreboard && <View style={{backgroundColor:'#000a', padding:8, marginTop:6, alignItems:'flex-end'}}><HudText parts={session.telemetry.hud.scoreboard.title} mask={mask} masked={streamerMode} />{session.telemetry.hud.scoreboard.lines.map((line, i) => <HudText key={i} parts={line.text} mask={mask} masked={streamerMode} />)}</View>}
        {session?.telemetry?.hud?.effects.map((effect, i) => <Text key={i} style={styles.muted}>{mask(`${effect.label} ${effect.countdown}`)}</Text>)}
      </View>
      <View style={styles.panel}><View style={styles.panelHeader}><Text style={styles.panelTitle}>Inventory</Text><Text style={styles.muted}>{session?.telemetry?.inventory?.length || 0} occupied slots</Text></View>
        <View style={styles.inventoryAutomation}><Toggle label="Auto-deposit inventory" value={selected.autoDepositToChest === true} onChange={toggleAutoDeposit} /><Text style={styles.help}>Visible chests and barrels within {selected.autoDepositRange || '5'} blocks.</Text></View>
        <View style={styles.inventory}>{session?.telemetry?.inventory?.length ? session.telemetry.inventory.map(item => <View key={item.slot} style={styles.item}>{item.resourceIcon && <Image source={{uri: item.resourceIcon}} resizeMode="contain" style={styles.itemIcon} />}<View style={styles.itemCopy}><Text numberOfLines={1} style={styles.itemName}>{item.displayName}</Text><Text style={styles.muted}>Slot {item.slot} · ×{item.count}</Text></View><Pressable accessibilityLabel={`Drop ${item.displayName}`} style={styles.dropButton} onPress={() => dropItem(item)}><Text style={styles.dangerText}>Drop</Text></Pressable></View>) : <Text style={styles.emptyLog}>Connect to inspect inventory.</Text>}</View>
      </View>
    </ScrollView>}

    <AccountModal streamerMode={streamerMode} value={editing} onClose={() => setEditing(null)} onSave={saveAccount} onDelete={account => {
      engineCommand({action: 'disconnect', accountId: account.id}).catch(() => {});
      setAccounts(old => old.filter(item => item.id !== account.id)); setSelectedId(accounts.find(item => item.id !== account.id)?.id || ''); setEditing(null);
    }} />
    <ShareModal visible={shareOpen} accounts={accounts} selected={selected} macros={macros} loaded={macrosLoaded} onMacrosChange={changeMacros} streamerMode={streamerMode} onClose={() => setShareOpen(false)} onProfile={data => { setShareOpen(false); setSettingsOpen(false); setEditing(normalizeAccount({...blankAccount(), ...data, port: String(data.port ?? '25565')})); }} />
    <GraphModal visible={graphOpen} accountId={selected?.id} accounts={accounts} macros={macros} loaded={macrosLoaded} onMacrosChange={changeMacros} streamerMode={streamerMode} onClose={() => setGraphOpen(false)} />
    <SettingsModal onGraph={() => setGraphOpen(true)} onShare={() => setShareOpen(true)} streamerMode={streamerMode} onStreamerMode={changeStreamerMode} visible={settingsOpen} accounts={accounts} onClose={() => setSettingsOpen(false)} onChange={setAccounts} />
    <ServerMenuModal value={session?.serverWindow || null} onClick={slot => selected && engineCommand({action: 'window-click', accountId: selected.id, slot}).catch((error: Error) => Alert.alert('Menu action failed', error.message))} onClose={() => selected && engineCommand({action: 'window-close', accountId: selected.id}).catch((error: Error) => Alert.alert('Close menu failed', error.message))} />
    <Modal transparent visible={Boolean(loginCode)} animationType="fade"><View style={styles.backdrop}><View style={styles.modalCard}><Text style={styles.title}>Microsoft sign-in</Text><Text style={styles.modalHelp}>Open Microsoft, switch to the account you want, then enter this code:</Text><Text selectable style={styles.deviceCode}>{loginCode?.code}</Text><Pressable style={styles.primary} onPress={openMicrosoftSignIn}><Text style={styles.primaryText}>Open Microsoft sign-in</Text></Pressable><Pressable style={styles.modalButton} onPress={() => setLoginCode(null)}><Text style={styles.buttonText}>Close</Text></Pressable></View></View></Modal>
  </SafeAreaView>;
}

function Stat({label, value, wide}: {label: string; value: string; wide?: boolean}) { return <View style={[styles.stat, wide && styles.statWide]}><Text style={styles.muted}>{label}</Text><Text numberOfLines={1} style={styles.statValue}>{value}</Text></View>; }
function Move({label, onPress}: {label: string; onPress: () => void}) { return <Pressable style={styles.move} onPress={onPress}><Text style={styles.buttonText}>{label}</Text></Pressable>; }

function Field({label, value, onChange, secret, keyboardType}: any) { return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><TextInput value={value} onChangeText={onChange} secureTextEntry={secret} keyboardType={keyboardType} placeholderTextColor="#626d7b" style={styles.input} /></View>; }
function VersionField({value, onChange}: {value: string; onChange: (value: string) => void}) {
  const [open, setOpen] = useState(false);
  return <View style={styles.field}><Text style={styles.fieldLabel}>Minecraft version</Text>
    <Pressable accessibilityRole="button" style={styles.versionButton} onPress={() => setOpen(true)}><Text style={styles.inputText}>{value ? `Minecraft ${value}` : 'Automatic (detect from server)'}</Text><Text style={styles.muted}>Change</Text></Pressable>
    <Text style={styles.help}>Choose Automatic, or select an exact version when a proxy hides the backend version.</Text>
    <Modal transparent visible={open} animationType="fade" onRequestClose={() => setOpen(false)}><View style={styles.backdrop}><View style={styles.versionModal}><View style={styles.panelHeader}><Text style={styles.panelTitle}>Game version</Text><Pressable onPress={() => setOpen(false)}><Text style={styles.link}>Close</Text></Pressable></View><FlatList
      data={['', ...SUPPORTED_GAME_VERSIONS]} keyExtractor={item => item || 'auto'}
      renderItem={({item}) => <Pressable style={[styles.versionOption, value === item && styles.versionOptionSelected]} onPress={() => {onChange(item); setOpen(false);}}><Text style={styles.buttonText}>{item ? `Minecraft ${item}` : 'Automatic (detect from server)'}</Text>{value === item && <Text style={styles.link}>Selected</Text>}</Pressable>}
    /></View></View></Modal>
  </View>;
}
function Toggle({label, value, onChange}: {label: string; value: boolean; onChange: (value: boolean) => void}) { return <View style={styles.toggleRow}><Text style={styles.toggleLabel}>{label}</Text><Switch value={value} onValueChange={onChange} trackColor={{false: '#364150', true: '#48bc7c'}} /></View>; }

function resourceArtLayout(resourceTitle?: ServerMenu['resourceTitle']) {
  const glyphs = (resourceTitle?.glyphs || []).slice(0, 160);
  const drawable: Array<ResourceGlyph & {x: number; width: number; height: number; ascentValue: number}> = [];
  let cursor = 0;
  let minX = 0;
  let maxX = 1;
  let baseline = 0;
  let belowBaseline = 0;
  glyphs.forEach(glyph => {
    const height = Math.max(1, Math.min(Number(glyph.renderHeight) || 8, 512));
    const ascentValue = Math.max(-512, Math.min(Number(glyph.ascent) || height, 512));
    const sourceWidth = Math.max(1, Number(glyph.sourceWidth) || 1);
    const sourceHeight = Math.max(1, Number(glyph.sourceHeight) || 1);
    const width = Math.max(1, Math.round(sourceWidth * (height / sourceHeight)));
    if (glyph.image) drawable.push({...glyph, x: cursor, width, height, ascentValue});
    minX = Math.min(minX, cursor);
    maxX = Math.max(maxX, cursor + width);
    baseline = Math.max(baseline, ascentValue);
    belowBaseline = Math.max(belowBaseline, height - ascentValue);
    cursor += Number.isFinite(Number(glyph.advance)) ? Number(glyph.advance) : width;
  });
  const width = Math.max(1, Math.min(Math.ceil(maxX - minX), 2048));
  const height = Math.max(1, Math.min(Math.ceil(baseline + belowBaseline), 1024));
  const scale = Math.min(2, 340 / width);
  return {drawable, minX, baseline, width, height, scale};
}

function ResourceTitleArt({resourceTitle}: {resourceTitle: NonNullable<ServerMenu['resourceTitle']>}) {
  const layout = resourceArtLayout(resourceTitle);
  return <View pointerEvents="none" style={[styles.resourceArt, {width: layout.width * layout.scale, height: layout.height * layout.scale}]}>
    {layout.drawable.map((glyph, index) => {
      const sourceWidth = Math.max(1, Number(glyph.sourceWidth) || 1);
      const sourceHeight = Math.max(1, Number(glyph.sourceHeight) || 1);
      const pixelScale = (glyph.height / sourceHeight) * layout.scale;
      return <View key={index} style={{position: 'absolute', overflow: 'hidden', left: (glyph.x - layout.minX) * layout.scale, top: (layout.baseline - glyph.ascentValue) * layout.scale, width: glyph.width * layout.scale, height: glyph.height * layout.scale}}>
        <Image source={{uri: glyph.image}} resizeMode="stretch" style={{position: 'absolute', left: -(Number(glyph.sourceX) || 0) * pixelScale, top: -(Number(glyph.sourceY) || 0) * pixelScale, width: Math.max(sourceWidth, Number(glyph.imageWidth) || sourceWidth) * pixelScale, height: Math.max(sourceHeight, Number(glyph.imageHeight) || sourceHeight) * pixelScale}} />
      </View>;
    })}
  </View>;
}

function ServerMenuModal({value, onClick, onClose}: {value: ServerMenu | null; onClick: (slot: number) => void; onClose: () => void}) {
  const slots = new Map((value?.slots || []).map(item => [item.slot, item]));
  const size = Math.max(0, Math.min(Number(value?.size) || 0, 256));
  const art = value?.resourceTitle && resourceArtLayout(value.resourceTitle);
  const custom = Boolean(art?.drawable.length && size >= 9 && art.width >= 100 && art.height >= 100);
  const slotSize = custom ? 16 * art!.scale : 34;
  const gap = custom ? 2 * art!.scale : 4;
  const gridWidth = (slotSize * 9) + (gap * 8);
  const grid = <View style={[styles.serverGrid, {width: gridWidth, gap}, custom && {position: 'absolute', left: 8 * art!.scale, top: 18 * art!.scale}]}>
    {Array.from({length: size}, (_, slot) => {
      const item = slots.get(slot);
      return <Pressable key={slot} disabled={!item} onPress={() => item && onClick(slot)} style={[styles.serverSlot, {width: slotSize, height: slotSize}, custom && styles.serverSlotCustom]}>
        {item?.resourceIcon ? <Image source={{uri: item.resourceIcon}} resizeMode="contain" style={styles.serverIcon} /> : item ? <Text numberOfLines={1} style={styles.serverFallback}>{item.displayName.slice(0, 1)}</Text> : null}
        {item && item.count > 1 && <Text style={styles.serverCount}>{item.count}</Text>}
      </Pressable>;
    })}
  </View>;
  return <Modal transparent visible={Boolean(value?.open)} animationType="fade" onRequestClose={onClose}>
    <View style={styles.backdrop}><View style={styles.serverModal}>
      <View style={styles.panelHeader}><View><Text style={styles.panelTitle}>{value?.title || 'Server menu'}</Text><Text style={styles.muted}>{value?.resourceTitle ? 'Server resource-pack artwork' : 'Interactive server menu'}</Text></View><Pressable style={styles.smallButton} onPress={onClose}><Text style={styles.buttonText}>Close</Text></Pressable></View>
      <ScrollView horizontal contentContainerStyle={styles.serverScroller}>
        {custom && value?.resourceTitle ? <View style={{width: art!.width * art!.scale, height: art!.height * art!.scale}}><ResourceTitleArt resourceTitle={value.resourceTitle} />{grid}</View> : grid}
      </ScrollView>
      <Text style={styles.serverHelp}>Tap an item to activate that server slot.</Text>
    </View></View>
  </Modal>;
}

function AccountModal({streamerMode, value, onClose, onSave, onDelete}: {streamerMode: boolean; value: Account | null; onClose: () => void; onSave: (value: Account) => void; onDelete: (value: Account) => void}) {
  const [draft, setDraft] = useState<Account | null>(value);
  useEffect(() => setDraft(value ? {...value, proxy: {...value.proxy}} : null), [value]);
  const set = (key: keyof Account, next: any) => draft && setDraft({...draft, [key]: next});
  const proxy = (key: keyof ProxyConfig, next: any) => draft && setDraft({...draft, proxy: {...draft.proxy, [key]: next}});
  return <Modal visible={Boolean(value && draft)} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
    {draft && <SafeAreaView style={styles.safe}><View style={styles.modalHeader}><Pressable onPress={onClose}><Text style={styles.link}>Cancel</Text></Pressable><Text style={styles.panelTitle}>Account setup</Text><Pressable onPress={() => onSave(draft)}><Text style={styles.link}>Save</Text></Pressable></View>
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        {draft.linkGroup && <View><Text style={styles.sectionTitle}>Link group: {streamerMode ? 'Link group' : draft.linkGroup.name}</Text><Pressable onPress={() => set('linkGroup', null)}><Text style={styles.link}>Leave group</Text></Pressable>{draft.linkGroup.categories.flatMap(category => (linkedProfiles.categories[category] || []).map((field: string) => draft.linkGroup!.excluded.includes(field) ? null : <Pressable key={field} onPress={() => set('linkGroup', {...draft.linkGroup!, excluded: [...draft.linkGroup!.excluded, field]})}><Text style={styles.link}>{field.replace(/([A-Z])/g, ' $1')} · Unlink this field</Text></Pressable>))}</View>}
        <Text style={styles.sectionTitle}>Connection</Text>
        <Field secret={streamerMode} label="Account label or Microsoft email" value={draft.username} onChange={(v: string) => set('username', v)} />
        <Text style={styles.help}>After sign-in, the account card shows your Minecraft name and head. This login value is kept for future sign-ins.</Text>
        <Field label="Server" value={draft.host} onChange={(v: string) => set('host', v)} />
        <Field label="Port" value={draft.port} onChange={(v: string) => set('port', v)} keyboardType="number-pad" />
        <VersionField value={draft.version} onChange={(v: string) => set('version', v)} />
        <Text style={styles.sectionTitle}>Automation</Text>
        <Text style={styles.sectionTitle}>Safety</Text>
        <Toggle label="Auto eat" value={draft.autoEat === true} onChange={v => set('autoEat', v)} />
        <Field label="Eat at food level" value={String(draft.autoEatThreshold ?? 14)} onChange={(v: string) => set('autoEatThreshold', Number(v))} keyboardType="number-pad" />
        <Toggle label="Equip totem on low health" value={draft.lowHealthTotem === true} onChange={v => set('lowHealthTotem', v)} />
        <Toggle label="Disconnect on low health" value={draft.lowHealthDisconnect === true} onChange={v => set('lowHealthDisconnect', v)} />
        <Field label="Low health threshold" value={String(draft.lowHealthThreshold ?? 6)} onChange={(v: string) => set('lowHealthThreshold', Number(v))} keyboardType="number-pad" />
        <Field label="Low health cooldown (minutes)" value={String(draft.lowHealthCooldownMinutes ?? 10)} onChange={(v: string) => set('lowHealthCooldownMinutes', Number(v))} keyboardType="number-pad" />
        <Toggle label="Limit online hours" value={draft.scheduleEnabled === true} onChange={v => set('scheduleEnabled', v)} />
        <Field label="Start time (HH:MM)" value={draft.scheduleStart ?? '00:00'} onChange={(v: string) => set('scheduleStart', v)} />
        <Field label="End time (HH:MM)" value={draft.scheduleEnd ?? '00:00'} onChange={(v: string) => set('scheduleEnd', v)} />
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, index) => <Toggle key={day} label={day} value={(draft.scheduleDays ?? [0, 1, 2, 3, 4, 5, 6]).includes(index)} onChange={v => set('scheduleDays', v ? [...(draft.scheduleDays ?? [0, 1, 2, 3, 4, 5, 6]), index] : (draft.scheduleDays ?? [0, 1, 2, 3, 4, 5, 6]).filter(dayIndex => dayIndex !== index))} />)}
        <Toggle label="Join when the app starts" value={draft.connectOnStartup} onChange={v => set('connectOnStartup', v)} />
        <Toggle label="Auto drink Ominous Bottle" value={draft.autoOminousBottle} onChange={v => set('autoOminousBottle', v)} />
        <Toggle label="Use lowest Ominous Bottle level first" value={draft.autoOminousOrder === 'lowest'} onChange={v => set('autoOminousOrder', v ? 'lowest' : 'highest')} />
        <Field label="Ominous cooldown (seconds; 0 disables)" value={draft.autoOminousCooldown} onChange={(v: string) => set('autoOminousCooldown', v)} keyboardType="number-pad" />
        <Toggle label="Auto golden apple" value={draft.autoGoldenApple} onChange={v => set('autoGoldenApple', v)} />
        <Field label="Golden apple health threshold (1–20)" value={draft.autoGoldenAppleHealth} onChange={(v: string) => set('autoGoldenAppleHealth', v)} keyboardType="number-pad" />
        <Toggle label="Prefer enchanted golden apples" value={draft.autoGoldenApplePreference === 'enchanted'} onChange={v => set('autoGoldenApplePreference', v ? 'enchanted' : 'normal')} />
        <Text style={styles.help}>Also eats an apple when recently damaged and Absorption or Regeneration is missing.</Text>
        <Toggle label="Auto armor" value={draft.autoArmor} onChange={v => set('autoArmor', v)} />
        <Toggle label="Disconnect at low health" value={draft.lowHealthDisconnect} onChange={v => set('lowHealthDisconnect', v)} />
        <Field label="Low health threshold (0–20)" value={draft.lowHealthThreshold} onChange={(v: string) => set('lowHealthThreshold', v)} keyboardType="number-pad" />
        <Toggle label="Disconnect when armor durability is low" value={draft.armorDisconnect} onChange={v => set('armorDisconnect', v)} />
        <Field label="Armor durability threshold (%)" value={draft.armorDisconnectThreshold} onChange={(v: string) => set('armorDisconnectThreshold', v)} keyboardType="number-pad" />
        <Toggle label="Disconnect when totems run out after a pop" value={draft.totemDisconnect} onChange={v => set('totemDisconnect', v)} />
        <Toggle label="Notify on safety disconnect" value={draft.safetyDisconnectNotify} onChange={v => set('safetyDisconnectNotify', v)} />
        <Field label="Reconnect cooldown (minutes)" value={draft.lowHealthCooldownMinutes} onChange={(v: string) => set('lowHealthCooldownMinutes', v)} keyboardType="number-pad" />
        <Field label="Replace armor below durability (%)" value={draft.autoArmorThreshold} onChange={(v: string) => set('autoArmorThreshold', v)} keyboardType="number-pad" />
        <Toggle label="Auto reconnect" value={draft.autoReconnect} onChange={v => set('autoReconnect', v)} />
        <Field label="Reconnect delay (seconds)" value={draft.autoReconnectDelay} onChange={(v: string) => set('autoReconnectDelay', v)} keyboardType="number-pad" />
        <Field label="Maximum attempts (0 = unlimited)" value={draft.autoReconnectMaxAttempts} onChange={(v: string) => set('autoReconnectMaxAttempts', v)} keyboardType="number-pad" />
        <Toggle label="Anti-AFK movement" value={draft.antiAfk} onChange={v => set('antiAfk', v)} />
        <Field label="Anti-AFK interval (seconds)" value={draft.antiAfkInterval} onChange={(v: string) => set('antiAfkInterval', v)} keyboardType="number-pad" />
        <Toggle label="Anti-AFK chat message" value={draft.antiAfkChatEnabled} onChange={v => set('antiAfkChatEnabled', v)} />
        {draft.antiAfkChatEnabled && <><Field label="Anti-AFK message" value={draft.antiAfkChatMessage} onChange={(v: string) => set('antiAfkChatMessage', v)} /><Field label="Chat interval (seconds; 10–86400)" value={draft.antiAfkChatIntervalSec} onChange={(v: string) => set('antiAfkChatIntervalSec', v)} keyboardType="number-pad" /><Text style={styles.help}>Requires anti-AFK movement to be enabled.</Text></>}
        <Field label="Message after joining" value={draft.joinMessage} onChange={(v: string) => set('joinMessage', v)} />
        <Field label="Message after changing servers" value={draft.serverChangeMessage} onChange={(v: string) => set('serverChangeMessage', v)} />
        <Field label="Automatic message delay (seconds)" value={draft.messageDelay} onChange={(v: string) => set('messageDelay', v)} keyboardType="number-pad" />
        <Field label="Server-message retries (0 disables; positive enables)" value={draft.serverChangeRetryMinutes} onChange={(v: string) => set('serverChangeRetryMinutes', v)} keyboardType="number-pad" />
        <Toggle label="Auto-deposit inventory" value={draft.autoDepositToChest === true} onChange={v => set('autoDepositToChest', v)} />
        <Field label="Auto-deposit range (1–16 blocks)" value={draft.autoDepositRange || '5'} onChange={(v: string) => set('autoDepositRange', v)} keyboardType="number-pad" />
        <Text style={styles.help}>Deposit trigger: {draft.autoDepositMode}</Text>
        <View style={styles.segmented}>{(['immediate', 'interval', 'inventoryFull', 'intervalOrFull'] as const).map(mode => <Pressable key={mode} style={[styles.segment, draft.autoDepositMode === mode && styles.segmentSelected]} onPress={() => set('autoDepositMode', mode)}><Text style={styles.buttonText}>{mode === 'immediate' ? 'Every scan' : mode === 'interval' ? 'Interval' : mode === 'inventoryFull' ? 'When full' : 'Interval or full'}</Text></Pressable>)}</View>
        {(draft.autoDepositMode === 'interval' || draft.autoDepositMode === 'intervalOrFull') && <Field label="Deposit interval (seconds; 1–86400)" value={draft.autoDepositInterval} onChange={(v: string) => set('autoDepositInterval', v)} keyboardType="number-pad" />}
        {(draft.autoDepositMode === 'inventoryFull' || draft.autoDepositMode === 'intervalOrFull') && <Field label="Free main-inventory slots to count as full (0–35)" value={draft.autoDepositFullThreshold} onChange={(v: string) => set('autoDepositFullThreshold', v)} keyboardType="number-pad" />}
        <Text style={styles.help}>Only containers with a clear line of sight are used. Turning this off stops remaining queued stacks.</Text>
        <Text style={styles.sectionTitle}>Proxy</Text>
        <Toggle label="Use a proxy for this account" value={draft.proxy.enabled} onChange={v => proxy('enabled', v)} />
        {draft.proxy.enabled && <><View style={styles.segmented}><Pressable style={[styles.segment, draft.proxy.type === 'socks5' && styles.segmentSelected]} onPress={() => proxy('type', 'socks5')}><Text style={styles.buttonText}>SOCKS5</Text></Pressable><Pressable style={[styles.segment, draft.proxy.type === 'http' && styles.segmentSelected]} onPress={() => proxy('type', 'http')}><Text style={styles.buttonText}>HTTP</Text></Pressable></View>
          <Field label="Proxy host" value={draft.proxy.host} onChange={(v: string) => proxy('host', v)} /><Field label="Proxy port" value={draft.proxy.port} onChange={(v: string) => proxy('port', v)} keyboardType="number-pad" /><Field secret={streamerMode} label="Proxy username (optional)" value={draft.proxy.username} onChange={(v: string) => proxy('username', v)} /><Field label="Proxy password (optional)" secret value={draft.proxy.password} onChange={(v: string) => proxy('password', v)} /></>}
        {value && <Pressable style={styles.deleteButton} onPress={() => Alert.alert('Delete account?', 'This removes its local settings.', [{text: 'Cancel'}, {text: 'Delete', style: 'destructive', onPress: () => onDelete(draft)}])}><Text style={styles.dangerText}>Delete account</Text></Pressable>}
      </ScrollView></SafeAreaView>}
  </Modal>;
}

type SharePreview = {kind: 'profile' | 'macro'; data: any; errors: {message: string}[]};
function ShareModal({visible, accounts, selected, macros, loaded, onMacrosChange, streamerMode, onClose, onProfile}: {visible: boolean; accounts: Account[]; selected?: Account; macros: any[]; loaded: boolean; onMacrosChange: (macros: any[]) => Promise<void>; streamerMode: boolean; onClose: () => void; onProfile: (data: Partial<Account>) => void}) {
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<SharePreview | null>(null);
  useEffect(() => { if (visible) { setPreview(null); setLink(''); } }, [visible]);
  const exportItem = async (kind: string, data: unknown) => {
    try { const message = await engineCommand<string>({action: 'share-export', kind, data}); await Share.share({message}); }
    catch (error: any) { Alert.alert('Export failed', error.message); }
  };
  const inspect = async () => {
    setPreview(null);
    try { setPreview(await engineCommand<SharePreview>({action: 'share-preview', value: link})); }
    catch (error: any) { Alert.alert('Invalid share link', error.message); }
  };
  const save = async () => {
    if (!preview) return;
    if (preview.kind === 'profile') { onProfile(preview.data); return; }
    if (!loaded) return;
    const next = [...macros, preview.data];
    try { await onMacrosChange(next); setPreview(null); setLink(''); Alert.alert('Macro saved', 'The macro is disabled. Enable it below to run on the selected account.'); }
    catch { Alert.alert('Storage error', 'The macro could not be saved.'); }
  };
  return <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}><SafeAreaView style={styles.safe}><View style={styles.modalHeader}><Text style={styles.panelTitle}>Share links</Text><Pressable onPress={onClose}><Text style={styles.link}>Done</Text></Pressable></View><ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
    <Text style={styles.sectionTitle}>Export</Text><Text style={styles.help}>Links omit account identities, credentials and macro text.</Text>
    {selected && <Pressable style={styles.modalButton} onPress={() => exportItem('profile', selected)}><Text style={styles.buttonText}>Share selected profile</Text></Pressable>}
    {macros.map((macro, index) => <View key={macro.id || index}><Pressable style={styles.modalButton} onPress={() => exportItem('macro', macro)}><Text style={styles.buttonText}>Share macro {index + 1}</Text></Pressable><Pressable disabled={!loaded || !selected} style={styles.modalButton} onPress={() => { if (selected) onMacrosChange(toggleMacro(macros, index, selected.id)).catch(() => Alert.alert('Storage error', 'Macro changes could not be saved.')); }}><Text style={styles.buttonText}>{macro.enabled === false ? 'Enable on selected account' : 'Disable macro'}</Text></Pressable></View>)}
    <Text style={styles.sectionTitle}>Import</Text><TextInput accessibilityLabel="Share link" value={link} onChangeText={value => {setLink(value); setPreview(null);}} autoCapitalize="none" autoCorrect={false} multiline style={styles.input} placeholder="Paste an AFK Desk share link" placeholderTextColor="#626d7b" /><Pressable style={styles.modalButton} onPress={inspect}><Text style={styles.buttonText}>Preview</Text></Pressable>
    {preview && <><Text style={styles.sectionTitle}>Preview {preview.kind}</Text><Text selectable style={styles.help}>{maskNames(JSON.stringify(preview.data, null, 2), accounts, streamerMode)}</Text>{preview.errors.map((error, index) => <Text key={index} style={styles.help}>{maskNames(error.message, accounts, streamerMode)}</Text>)}<Text style={styles.help}>{preview.kind === 'profile' ? 'Continue to enter an account label and review settings before saving.' : 'Macros are imported disabled. Enable a saved macro to run it on the selected account.'}</Text><Pressable style={styles.primary} onPress={save}><Text style={styles.primaryText}>{preview.kind === 'profile' ? 'Continue to account editor' : 'Save macro'}</Text></Pressable></>}
  </ScrollView></SafeAreaView></Modal>;
}

function GraphModal({visible, accountId, accounts, macros, loaded, onMacrosChange, streamerMode, onClose}: {visible: boolean; accountId?: string; accounts: Account[]; macros: any[]; loaded: boolean; onMacrosChange: (macros: any[]) => Promise<void>; streamerMode: boolean; onClose: () => void}) {
  const [json, setJson] = useState('');
  const [graph, setGraph] = useState<any>(null);
  const mask = (value: string) => maskNames(value, accounts, streamerMode);
  const inspect = () => { try { setGraph(graphCards(json)); } catch (error: any) { setGraph(null); Alert.alert('Invalid graph', mask(error.message)); } };
  const command = (action: string) => { if (!accountId) { Alert.alert('Select an account'); return; } engineCommand({action, accountId, ...(action === 'macro-run-graph' ? {graph: JSON.parse(json)} : {})}).catch((error: Error) => Alert.alert('Macro', mask(error.message))); };
  const save = async () => {
    try {
      const next = storeGraph(macros, JSON.parse(json), accountId);
      await onMacrosChange(next);
      setJson(JSON.stringify(next[next.length - 1]));
      Alert.alert('Macro saved', 'Enabled on the selected account. Timer triggers appear in Next runs.');
    } catch (error: any) { Alert.alert('Macro', mask(error.message)); }
  };
  return <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}><SafeAreaView style={styles.safe}><View style={styles.modalHeader}><Text style={styles.panelTitle}>Macro graph</Text><Pressable onPress={onClose}><Text style={styles.link}>Done</Text></Pressable></View><ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
    <Text style={styles.help}>Paste version 3 graph JSON to view its nodes and connections.</Text><TextInput accessibilityLabel="Graph JSON" value={json} onChangeText={value => {setJson(value); setGraph(null);}} secureTextEntry={streamerMode} autoCapitalize="none" autoCorrect={false} style={styles.input} placeholder="Graph JSON" placeholderTextColor="#626d7b" /><Pressable style={styles.modalButton} onPress={inspect}><Text style={styles.buttonText}>View graph</Text></Pressable>
    {graph && <><Text style={styles.sectionTitle}>{mask(graph.name)}</Text><Pressable disabled={!loaded || !accountId} style={styles.modalButton} onPress={save}><Text style={styles.buttonText}>Save and enable on selected account</Text></Pressable><Pressable style={styles.modalButton} onPress={() => command('macro-run-graph')}><Text style={styles.buttonText}>Run</Text></Pressable><Pressable style={styles.modalButton} onPress={() => command('macro-stop')}><Text style={styles.buttonText}>Stop</Text></Pressable>{graph.nodes.map((node: any) => <View key={node.id} style={[styles.panel, styles.form]}><Text style={styles.panelTitle}>{mask(node.label)} · {mask(node.id)}</Text><Text style={styles.help}>{mask(node.kind)}{node.disabled ? ' · disabled' : ''}</Text><Text selectable style={styles.help}>{mask(node.params)}</Text><Text style={styles.help}>{node.connections.length ? node.connections.map(mask).join('\n') : 'No outgoing connections'}</Text></View>)}</>}
  </ScrollView></SafeAreaView></Modal>;
}

function SettingsModal({onGraph, onShare, streamerMode, onStreamerMode, visible, accounts, onClose, onChange}: {onGraph: () => void; onShare: () => void; streamerMode: boolean; onStreamerMode: (value: boolean) => void; visible: boolean; accounts: Account[]; onClose: () => void; onChange: (accounts: Account[]) => void}) {
  const allStartup = accounts.length > 0 && accounts.every(account => account.connectOnStartup);
  return <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}><SafeAreaView style={styles.safe}><View style={styles.modalHeader}><Text style={styles.panelTitle}>Settings</Text><Pressable onPress={onClose}><Text style={styles.link}>Done</Text></Pressable></View><View style={styles.form}>
    <Text style={styles.sectionTitle}>Macro graph</Text><Pressable style={styles.modalButton} onPress={onGraph}><Text style={styles.buttonText}>View graph JSON</Text></Pressable>
    <Text style={styles.sectionTitle}>Share links</Text><Pressable style={styles.modalButton} onPress={onShare}><Text style={styles.buttonText}>Import or export profiles and macros</Text></Pressable>
    <Text style={styles.sectionTitle}>Startup</Text><Toggle label="Connect every account on app start" value={allStartup} onChange={value => onChange(accounts.map(account => ({...account, connectOnStartup: value})))} />
    <Text style={styles.sectionTitle}>Background operation</Text><Text style={styles.help}>Android keeps the AFK engine in a foreground service with a persistent notification. iOS can maintain sessions while open, but the operating system may suspend network connections in the background.</Text>
    <Text style={styles.sectionTitle}>Privacy</Text><Toggle label="Streamer mode" value={streamerMode} onChange={onStreamerMode} /><Text style={styles.help}>Hide account names in the app.</Text><Text style={styles.help}>Microsoft passwords are never requested or saved. Authentication tokens and account settings stay in this app's private storage.</Text>
  </View></SafeAreaView></Modal>;
}

const styles = StyleSheet.create({
  safe: {flex: 1, backgroundColor: '#090c10'}, flex: {flex: 1}, header: {height: 66, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#252d38'}, brand: {fontSize: 20, fontWeight: '800', color: '#f4f6f8'}, muted: {fontSize: 11, color: '#8f9baa'},
  accountStrip: {height: 84, flexDirection: 'row', borderBottomWidth: 1, borderColor: '#252d38'}, accountStripContent: {padding: 8, gap: 7}, accountCard: {width: 190, flexDirection: 'row', borderRadius: 8, borderWidth: 1, borderColor: '#252d38', backgroundColor: '#11161e'}, accountCardSelected: {borderColor: '#60d394', backgroundColor: '#161c25'}, accountSelect: {flex: 1, minWidth: 0, padding: 8, flexDirection: 'row', alignItems: 'center', gap: 8}, accountCopy: {flex: 1, minWidth: 0}, accountName: {fontWeight: '700', fontSize: 12, color: '#f4f6f8'}, avatar: {width: 36, height: 36, borderRadius: 6}, avatarFallback: {width: 36, height: 36, borderRadius: 6, backgroundColor: '#202833', alignItems: 'center', justifyContent: 'center'}, avatarLetter: {fontWeight: '800', color: '#f4f6f8'}, dot: {width: 7, height: 7, borderRadius: 4, backgroundColor: '#626d7b'}, dotOnline: {backgroundColor: '#60d394'}, orderRow: {width: 24, justifyContent: 'space-evenly', alignItems: 'center', borderLeftWidth: 1, borderColor: '#252d38'}, order: {fontSize: 22, color: '#8f9baa'}, addCard: {width: 52, margin: 8, marginLeft: 0, borderRadius: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: '#364150', alignItems: 'center', justifyContent: 'center'}, addText: {fontSize: 26, color: '#60d394'},
  page: {flex: 1}, pageContent: {padding: 14, gap: 14, paddingBottom: 36}, empty: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30, gap: 14}, titleRow: {flexDirection: 'row', alignItems: 'center', gap: 8}, title: {fontSize: 23, fontWeight: '800', color: '#f4f6f8'}, status: {marginTop: 3, color: '#8f9baa', fontSize: 11, textTransform: 'capitalize'}, smallButton: {height: 38, paddingHorizontal: 13, borderRadius: 7, backgroundColor: '#161c25', borderWidth: 1, borderColor: '#364150', alignItems: 'center', justifyContent: 'center'}, primarySmall: {height: 38, paddingHorizontal: 13, borderRadius: 7, backgroundColor: '#60d394', alignItems: 'center', justifyContent: 'center'}, dangerSmall: {height: 38, paddingHorizontal: 13, borderRadius: 7, borderWidth: 1, borderColor: '#7a4045', alignItems: 'center', justifyContent: 'center'}, buttonText: {color: '#f4f6f8', fontWeight: '700', fontSize: 12}, primaryText: {color: '#06120c', fontWeight: '800'}, dangerText: {color: '#f16e74', fontWeight: '700'},
  panel: {borderWidth: 1, borderColor: '#252d38', borderRadius: 10, overflow: 'hidden', backgroundColor: '#11161e'}, console: {height: 440, borderWidth: 1, borderColor: '#252d38', borderRadius: 10, overflow: 'hidden', backgroundColor: '#11161e'}, panelHeader: {minHeight: 52, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#252d38'}, panelTitle: {fontSize: 14, fontWeight: '800', color: '#f4f6f8'}, consoleHeaderActions: {flexDirection: 'row', alignItems: 'center', gap: 10}, followButton: {paddingVertical: 8, paddingHorizontal: 4}, logList: {flex: 1, paddingHorizontal: 12}, emptyLog: {padding: 18, color: '#626d7b', textAlign: 'center'}, logLine: {flexDirection: 'row', gap: 8, paddingVertical: 4}, time: {width: 54, color: '#626d7b', fontSize: 10}, logText: {flex: 1, color: '#c5cbd3', fontSize: 11, fontFamily: 'monospace'}, error: {color: '#ff9da2'}, sent: {color: '#8ee7b5'}, chatSuggestions: {paddingHorizontal: 8, paddingVertical: 6, gap: 6, borderTopWidth: 1, borderColor: '#252d38'}, chatSuggestion: {maxWidth: 240, minHeight: 38, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 7, borderWidth: 1, borderColor: '#364150', backgroundColor: '#161c25'}, chatSuggestionText: {color: '#f4f6f8', fontFamily: 'monospace', fontSize: 11}, chatRow: {height: 56, padding: 8, gap: 8, flexDirection: 'row', borderTopWidth: 1, borderColor: '#252d38'}, chatInput: {flex: 1, paddingHorizontal: 11, borderWidth: 1, borderColor: '#364150', borderRadius: 7, backgroundColor: '#0c1016', color: '#f4f6f8'}, send: {width: 62, borderRadius: 7, backgroundColor: '#161c25', alignItems: 'center', justifyContent: 'center'},
  statsRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 8}, stat: {minWidth: 90, flexGrow: 1, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: '#252d38', backgroundColor: '#11161e'}, statWide: {minWidth: 180}, statValue: {marginTop: 4, color: '#f4f6f8', fontSize: 13, fontWeight: '700'}, moveGrid: {width: 176, alignSelf: 'center', paddingVertical: 18, flexDirection: 'row', flexWrap: 'wrap', gap: 6}, move: {width: 54, height: 46, borderRadius: 7, borderWidth: 1, borderColor: '#364150', backgroundColor: '#161c25', alignItems: 'center', justifyContent: 'center'}, moveActions: {padding: 12, paddingTop: 0, flexDirection: 'row', justifyContent: 'center', gap: 7}, inventoryAutomation: {paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderColor: '#252d38'}, inventory: {padding: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 7}, item: {width: '100%', minHeight: 58, padding: 8, gap: 8, flexDirection: 'row', alignItems: 'center', borderRadius: 7, backgroundColor: '#0c1016', borderWidth: 1, borderColor: '#252d38'}, itemIcon: {width: 36, height: 36}, itemCopy: {flex: 1, minWidth: 0}, itemName: {fontSize: 11, color: '#f4f6f8', fontWeight: '700'}, dropButton: {minWidth: 54, height: 38, paddingHorizontal: 8, borderRadius: 6, borderWidth: 1, borderColor: '#7a4045', alignItems: 'center', justifyContent: 'center'},
  backdrop: {flex: 1, padding: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(3,5,8,.82)'}, modalCard: {width: '100%', maxWidth: 440, padding: 22, gap: 14, borderRadius: 12, backgroundColor: '#11161e', borderWidth: 1, borderColor: '#364150'}, modalHelp: {color: '#8f9baa', lineHeight: 20}, deviceCode: {padding: 16, borderRadius: 8, backgroundColor: '#090c10', color: '#f4f6f8', fontSize: 28, fontWeight: '800', letterSpacing: 3, textAlign: 'center'}, primary: {minHeight: 46, paddingHorizontal: 16, borderRadius: 7, backgroundColor: '#60d394', alignItems: 'center', justifyContent: 'center'}, modalButton: {minHeight: 44, borderRadius: 7, backgroundColor: '#161c25', alignItems: 'center', justifyContent: 'center'}, modalHeader: {height: 58, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#252d38'}, link: {color: '#60d394', fontWeight: '700'}, serverModal: {width: '100%', maxWidth: 420, maxHeight: '90%', overflow: 'hidden', borderRadius: 12, backgroundColor: '#11161e', borderWidth: 1, borderColor: '#364150'}, serverScroller: {minWidth: '100%', minHeight: 150, padding: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#c6c6c6'}, resourceArt: {position: 'absolute', left: 0, top: 0}, serverGrid: {flexDirection: 'row', flexWrap: 'wrap'}, serverSlot: {position: 'relative', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderTopColor: '#ffffff', borderLeftColor: '#ffffff', borderRightColor: '#555555', borderBottomColor: '#555555', backgroundColor: '#8b8b8b'}, serverSlotCustom: {borderWidth: 0, backgroundColor: 'transparent'}, serverIcon: {width: '88%', height: '88%'}, serverFallback: {color: '#202020', fontWeight: '800'}, serverCount: {position: 'absolute', right: 1, bottom: 0, color: '#ffffff', fontSize: 9, fontWeight: '800', textShadowColor: '#000000', textShadowRadius: 2}, serverHelp: {padding: 12, color: '#8f9baa', fontSize: 11},
  form: {padding: 18, gap: 12}, sectionTitle: {marginTop: 8, paddingBottom: 6, borderBottomWidth: 1, borderColor: '#252d38', color: '#f4f6f8', fontSize: 14, fontWeight: '800'}, field: {gap: 6}, fieldLabel: {fontSize: 11, fontWeight: '700', color: '#c8cdd4'}, input: {height: 44, paddingHorizontal: 11, borderRadius: 7, borderWidth: 1, borderColor: '#364150', backgroundColor: '#0c1016', color: '#f4f6f8'}, inputText: {color: '#f4f6f8', fontWeight: '600'}, versionButton: {height: 46, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 7, borderWidth: 1, borderColor: '#364150', backgroundColor: '#0c1016'}, versionModal: {width: '100%', maxWidth: 420, maxHeight: '84%', overflow: 'hidden', borderRadius: 12, backgroundColor: '#11161e', borderWidth: 1, borderColor: '#364150'}, versionOption: {minHeight: 46, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#252d38'}, versionOptionSelected: {backgroundColor: '#1a2633'}, help: {color: '#8f9baa', fontSize: 11, lineHeight: 17}, toggleRow: {minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}, toggleLabel: {flex: 1, color: '#f4f6f8', fontWeight: '600'}, segmented: {height: 42, flexDirection: 'row', padding: 3, borderRadius: 8, backgroundColor: '#0c1016'}, segment: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 6}, segmentSelected: {backgroundColor: '#364150'}, deleteButton: {height: 46, marginTop: 14, borderRadius: 7, borderWidth: 1, borderColor: '#7a4045', alignItems: 'center', justifyContent: 'center'},
});

export default App;

function HudText({parts, mask, masked}: {parts: Segment[]; mask: (text: string) => string; masked: boolean}) { return <Text style={{color:'#fff'}}>{masked ? mask(parts.map(p => p.text).join('')) : parts.map((p, i) => <Text key={i} style={{color:p.color}}>{p.text}</Text>)}</Text>; }
