import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadReadNotificationIds,
  markNotificationsRead,
  unseenNotificationCount,
  MAX_READ_NOTIFICATION_IDS,
  type KeyValueStorage,
} from './notifications';

function fakeStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const notifs = [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }];

test('read ids persist across reloads; only new notifications are unseen', () => {
  const storage = fakeStorage();
  assert.equal(unseenNotificationCount(notifs, loadReadNotificationIds('t1', storage)), 3);

  // Opening the panel marks current notifications read and saves them.
  const read = markNotificationsRead('t1', [], ['a1', 'a2', 'a3'], storage);
  assert.equal(unseenNotificationCount(notifs, read), 0);

  // Site reopened: stored read set is loaded, nothing shows unread again.
  const reloaded = loadReadNotificationIds('t1', storage);
  assert.equal(unseenNotificationCount(notifs, reloaded), 0);

  // A new submission arrives: exactly that one is unseen.
  const withNew = [{ id: 'a4' }, ...notifs];
  assert.equal(unseenNotificationCount(withNew, reloaded), 1);
});

test('read state is per teacher', () => {
  const storage = fakeStorage();
  markNotificationsRead('t1', [], ['a1'], storage);
  assert.deepEqual(loadReadNotificationIds('t2', storage), []);
  assert.equal(unseenNotificationCount(notifs, loadReadNotificationIds('t2', storage)), 3);
});

test('stored read ids are capped and de-duplicated', () => {
  const storage = fakeStorage();
  const many = Array.from({ length: MAX_READ_NOTIFICATION_IDS + 50 }, (_, i) => `id-${i}`);
  const saved = markNotificationsRead('t1', many, ['id-0', 'id-0'], storage);
  assert.equal(saved.length, MAX_READ_NOTIFICATION_IDS);
  assert.equal(saved[0], 'id-0');
  assert.equal(loadReadNotificationIds('t1', storage).length, MAX_READ_NOTIFICATION_IDS);
});

test('corrupt storage falls back to empty read set', () => {
  const storage = fakeStorage();
  storage.setItem('primequiz_teacher_notif_read_v1:t1', '{not json');
  assert.deepEqual(loadReadNotificationIds('t1', storage), []);
});
