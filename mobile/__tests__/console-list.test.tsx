import React from 'react';
import {afterEach, beforeEach, expect, jest, test} from '@jest/globals';
import renderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import nodejs from 'nodejs-mobile-react-native';
import App from '../App';

jest.setTimeout(60000);

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-keychain');
jest.mock('nodejs-mobile-react-native', () => ({
  start: jest.fn(),
  channel: {addListener: jest.fn(() => ({remove: jest.fn()})), post: jest.fn()},
}));

const account = {id: 'acct', username: 'owner@example.com', minecraftName: 'OwnerIGN', host: 'localhost', connectOnStartup: false};
type EngineEvent = {type: string; accountId: string; payload: Record<string, unknown>};
let app: renderer.ReactTestRenderer;

function engineListener() {
  return (nodejs.channel.addListener as jest.Mock).mock.calls.find(([name]) => name === 'engine-event')![1] as (event: EngineEvent) => void;
}
function logEvent(i: number, extra: Record<string, unknown> = {}): EngineEvent {
  return {type: 'log', accountId: account.id, payload: {kind: 'chat', message: `line ${i} from OwnerIGN`, at: 1_700_000_000_000 + i * 1000, ...extra}};
}
const texts = () => app.root.findAllByType(Text).map(node => node.props.children).filter(child => typeof child === 'string') as string[];
const renderedLines = () => texts().filter(text => /^line \d+ from /.test(text) || /^line \d+ from \S+$/.test(text)).length;

async function mountWithLogs(count: number) {
  await act(async () => { app = renderer.create(<App />); });
  const listener = engineListener();
  await act(async () => { for (let i = 0; i < count; i++) listener(logEvent(i)); });
  return listener;
}

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  await AsyncStorage.setItem('afkdesk.mobile.accounts.v1', JSON.stringify([account]));
});
afterEach(() => {
  if (app) { act(() => app.unmount()); }
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('a new message re-renders only its own line, not every line in a full console', async () => {
  jest.useFakeTimers({doNotFake: ['performance']}); // keep a real clock for the timing below
  const listener = await mountWithLogs(500);
  expect(renderedLines()).toBe(500);
  // Each line formats its time once per render, so this counts line renders.
  const formatTime = jest.spyOn(Date.prototype, 'toLocaleTimeString');
  const started = performance.now();
  for (let i = 500; i < 520; i++) await act(async () => { listener(logEvent(i)); });
  const msPerMessage = (performance.now() - started) / 20;
  const rendersPerMessage = formatTime.mock.calls.length / 20;
  // Timing is printed for before/after comparison only (machine dependent).
  console.log(`console: ${rendersPerMessage} line renders and ${msPerMessage.toFixed(1)} ms per new message with 500 lines`);
  expect(rendersPerMessage).toBeLessThan(5);
});

test('the empty console still says messages will appear', async () => {
  await act(async () => { app = renderer.create(<App />); });
  expect(texts()).toContain('Messages will appear here.');
});

test('chat links stay tappable and plain lines keep their text', async () => {
  const listener = await mountWithLogs(3);
  await act(async () => {
    listener(logEvent(3, {message: 'Click here', segments: [{text: 'Click here', click: {action: 'suggest_command', value: '/spawn'}}]}));
  });
  const link = app.root.findAllByType(Text).find(node => node.props.children === 'Click here' && node.props.accessibilityRole === 'link');
  expect(link).toBeDefined();
  expect(typeof link!.props.onPress).toBe('function');
  expect(texts()).toContain('line 0 from OwnerIGN');
});

test('streamer mode keeps hiding account names in console lines', async () => {
  await AsyncStorage.setItem('afkdesk.mobile.streamerMode', 'true');
  await mountWithLogs(5);
  const consoleLines = texts().filter(text => /^line \d+ from /.test(text));
  expect(consoleLines.length).toBeGreaterThan(0);
  expect(consoleLines.some(text => text.includes('OwnerIGN'))).toBe(false);
});
