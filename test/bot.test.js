'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, textEvent, postbackEvent } = require('./helpers');

test('一般訊息 → 存檔並回覆分類、時間與本週次數', async () => {
  const { store, app } = await setup();
  const [msg] = await app.bot.handleEvent(textEvent('跑步 30分鐘'));
  assert.match(msg.text, /已記錄：🏃 運動/);
  assert.match(msg.text, /跑步｜30 分鐘/);
  assert.match(msg.text, /本週 1 次／目標 3 次/);
  assert.equal(msg.quickReply.items.length, 2);
  const [rec] = await store.listRecords();
  assert.equal(rec.duration_min, 30);
  assert.equal(rec.raw_text, '跑步 30分鐘');
});

test('達成每週目標會提示', async () => {
  const { app } = await setup();
  await app.bot.handleEvent(textEvent('運動'));
  await app.bot.handleEvent(textEvent('運動'));
  const [msg] = await app.bot.handleEvent(textEvent('運動'));
  assert.match(msg.text, /達成 🎉/);
  assert.match(msg.text, /距上次 同一天/);
});

test('無法分類 → 跳出分類按鈕，按了就改分類', async () => {
  const { store, app } = await setup();
  const [msg] = await app.bot.handleEvent(textEvent('看牙醫'));
  assert.match(msg.text, /不確定是哪一類/);
  const btn = msg.quickReply.items.find((i) => i.action.label.includes('工作'));
  const [msg2] = await app.bot.handleEvent(postbackEvent(btn.action.data));
  assert.match(msg2.text, /已改成：💼 工作/);
  assert.equal((await store.listRecords())[0].category_id, (await store.listCategories()).find((c) => c.name === '工作').id);
});

test('復原：指令與按鈕', async () => {
  const { store, app } = await setup();
  await app.bot.handleEvent(textEvent('倒垃圾'));
  const [m1] = await app.bot.handleEvent(textEvent('買菜 200'));
  assert.equal((await store.listRecords()).length, 2);
  const undo = m1.quickReply.items.find((i) => i.action.label.includes('復原'));
  await app.bot.handleEvent(postbackEvent(undo.action.data));
  assert.equal((await store.listRecords()).length, 1);
  const [m2] = await app.bot.handleEvent(textEvent('復原'));
  assert.match(m2.text, /已刪除：🗑️ 倒垃圾/);
  assert.equal((await store.listRecords()).length, 0);
});

test('不能動別人的紀錄', async () => {
  const { store, app } = await setup();
  const [m] = await app.bot.handleEvent(textEvent('倒垃圾', 'U1'));
  await app.bot.handleEvent(postbackEvent(m.quickReply.items[1].action.data, 'U2'));
  assert.equal((await store.listRecords()).length, 1);
});

test('LINE 重送同一事件不會重複記錄', async () => {
  const { store, app } = await setup();
  const ev = textEvent('倒垃圾');
  await app.bot.handleEvent(ev);
  assert.deepEqual(await app.bot.handleEvent({ ...ev, deliveryContext: { isRedelivery: true } }), []);
  assert.equal((await store.listRecords()).length, 1);
});

test('指令：今天、本週、本月、分類、說明、我的ID', async () => {
  const { app } = await setup();
  await app.bot.handleEvent(textEvent('倒垃圾'));
  await app.bot.handleEvent(textEvent('買菜 350'));
  assert.match((await app.bot.handleEvent(textEvent('今天')))[0].text, /今天（2 筆）/);
  const week = (await app.bot.handleEvent(textEvent('本週')))[0].text;
  assert.match(week, /12\/7–12\/13/);
  assert.match(week, /🥬 買菜　1 次・\$350（上次：今天）/);
  assert.match((await app.bot.handleEvent(textEvent('本月')))[0].text, /本月（12 月）/);
  assert.match((await app.bot.handleEvent(textEvent('分類')))[0].text, /跑步/);
  assert.match((await app.bot.handleEvent(textEvent('說明')))[0].text, /直接傳/);
  assert.match((await app.bot.handleEvent(textEvent('我的ID')))[0].text, /U1/);
});

test('ALLOWED_USER_IDS：陌生人不能記錄', async () => {
  const { store, app } = await setup({ allowedUserIds: ['Uowner'] });
  const [m] = await app.bot.handleEvent(textEvent('倒垃圾', 'Ustranger'));
  assert.match(m.text, /私人紀錄機器人/);
  assert.equal((await store.listRecords()).length, 0);
  await app.bot.handleEvent(textEvent('倒垃圾', 'Uowner'));
  assert.equal((await store.listRecords()).length, 1);
});
