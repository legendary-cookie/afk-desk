import React from 'react';
import {afterEach, beforeEach, expect, jest, test} from '@jest/globals';
import renderer, {act} from 'react-test-renderer';
import {Alert, Text} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import nodejs from 'nodejs-mobile-react-native';
import {openExternalUrl} from '../external-links';
import App from '../App';

// Chat commands and links come from the server: a tap must show exactly what will
// happen and do nothing until the user agrees.

jest.setTimeout(30000);
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-keychain');
jest.mock('nodejs-mobile-react-native', () => ({
  start: jest.fn(),
  channel: {addListener: jest.fn(() => ({remove: jest.fn()})), post: jest.fn()},
}));
jest.mock('../external-links', () => ({openExternalUrl: jest.fn(async () => {}), openMicrosoftSignIn: jest.fn()}));

type AlertButton = {text?: string; onPress?: () => void};
const account = {id: 'acct', username: 'owner@example.com', host: 'localhost', connectOnStartup: false};
let app: renderer.ReactTestRenderer;

function engineListener() {
  return (nodejs.channel.addListener as jest.Mock).mock.calls.find(([name]) => name === 'engine-event')![1] as (event: unknown) => void;
}
const chatPosts = () => (nodejs.channel.post as jest.Mock).mock.calls.filter(([, payload]) => (payload as {action?: string}).action === 'chat');

async function showLink(text: string, click: {action: string; value: string}) {
  await act(async () => { app = renderer.create(<App />); });
  await act(async () => {
    engineListener()({type: 'log', accountId: account.id, payload: {kind: 'chat', message: text, at: 1_700_000_000_000, segments: [{text, click}]}});
  });
  return app.root.findAllByType(Text).find(node => node.props.children === text && node.props.accessibilityRole === 'link')!;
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

test('a chat command is shown and only sent after Run', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const link = await showLink('[Claim reward]', {action: 'run_command', value: '/pay attacker 100000'});
  await act(async () => { link.props.onPress(); });
  expect(alert).toHaveBeenCalledWith('Run this command?', '/pay attacker 100000', expect.any(Array));
  expect(chatPosts()).toHaveLength(0);
  const buttons = alert.mock.calls[0][2] as AlertButton[];
  expect(buttons.map(button => button.text)).toEqual(['Cancel', 'Run']);
  await act(async () => { buttons[1].onPress!(); });
  expect(chatPosts()).toHaveLength(1);
  expect(chatPosts()[0][1]).toEqual(expect.objectContaining({action: 'chat', accountId: account.id, value: '/pay attacker 100000'}));
});

test('a chat link shows its full address and only opens after Open', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const link = await showLink('Verify your account', {action: 'open_url', value: 'https://login.example.net/verify'});
  await act(async () => { link.props.onPress(); });
  expect(alert).toHaveBeenCalledWith('Open this link?', 'https://login.example.net/verify', expect.any(Array));
  expect(openExternalUrl).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2] as AlertButton[];
  await act(async () => { buttons[1].onPress!(); });
  expect(openExternalUrl).toHaveBeenCalledWith('https://login.example.net/verify');
});
