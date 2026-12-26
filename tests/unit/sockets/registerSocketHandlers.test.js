import test, { mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const calls = { userFind: [], chatExists: [], updates: [], savedMessages: [], starts: [], cleanups: [] };
let verifiedClaims;
let profileResult;
let profileResults;
let chatExistsResult;
let savedChat;
const userModel = { findOne: async (...args) => { calls.userFind.push(args); return profileResults ? profileResults.shift() : profileResult; } };
const chatModel = {
  exists: async (...args) => { calls.chatExists.push(args); return chatExistsResult; },
  updateMany: async (...args) => { calls.updates.push(args); },
  updateOne: async (...args) => { calls.updates.push(args); },
};
const auth = { auth: () => ({ verifyIdToken: async () => verifiedClaims }) };
const authMock = { admin: auth };
const chatService = {
  saveMessage: async (...args) => { calls.savedMessages.push(args); return savedChat; },
};
const nodeMajorVersion = Number(process.versions.node.split(".")[0]);
const defaultMock = (value) => nodeMajorVersion >= 26 ? { exports: { default: value } } : { defaultExport: value };
const namedMock = (value) => nodeMajorVersion >= 26 ? { exports: value } : { namedExports: value };
mock.module(pathToFileURL(resolve(process.cwd(), "models/ChatScema.js")), defaultMock(chatModel));
mock.module(pathToFileURL(resolve(process.cwd(), "models/UserDetailSchema.js")), defaultMock(userModel));
mock.module(pathToFileURL(resolve(process.cwd(), "middleware/auth.js")), namedMock(authMock));
mock.module(pathToFileURL(resolve(process.cwd(), "services/chatService.js")), namedMock(chatService));
const { registerSocketHandlers } = await import(pathToFileURL(resolve(process.cwd(), "sockets/registerSocketHandlers.js")));
const userId = "0123456789abcdef01234567";
const chatId = "abcdef0123456789abcdef01";
const createIO = () => {
  const io = { middlewares: [], listeners: {}, outgoing: [], roomEvents: [] };
  io.use = (handler) => io.middlewares.push(handler);
  io.on = (event, handler) => { io.listeners[event] = handler; };
  io.emit = (event, payload) => io.outgoing.push({ event, payload });
  io.to = (room) => ({ emit: (event, payload) => io.roomEvents.push({ room, event, payload }) });
  return io;
};
const createSocket = (id = "socket-1") => ({
  id,
  handshake: { auth: { token: "valid-token" } },
  data: {},
  handlers: {},
  joined: [],
  left: [],
  emitted: [],
  on(event, handler) { this.handlers[event] = handler; },
  join(room) { this.joined.push(room); },
  leave(room) { this.left.push(room); },
  emit(event, payload) { this.emitted.push({ event, payload }); },
});
const quiet = async (operation) => {
  const original = console.log;
  console.log = () => {};
  try { return await operation(); } finally { console.log = original; }
};
const setupConnectedSocket = async () => {
  const io = createIO();
  const searchService = {
    userRoom: (id) => `user:${id}`,
    startSearch: async (...args) => { calls.starts.push(args); },
    cleanupSearch: async (...args) => { calls.cleanups.push(args); },
    cleanupSocketSearches: async (...args) => { calls.cleanups.push(args); },
  };
  registerSocketHandlers(io, searchService);
  const socket = createSocket();
  socket.user = { _id: { toString: () => userId } };
  await quiet(async () => io.listeners.connection(socket));
  return { io, socket, searchService };
};

beforeEach(() => {
  for (const list of Object.values(calls)) list.length = 0;
  verifiedClaims = { uid: "firebase-user", email: "Person@Example.com" };
  profileResult = { _id: { toString: () => userId } };
  profileResults = null;
  chatExistsResult = true;
  savedChat = { messages: [{ content: "hello" }] };
});

test("socket authentication rejects connections without a token", async () => {
  const io = createIO();
  registerSocketHandlers(io, { userRoom: () => "user:test" });
  let authError;
  await io.middlewares[0]({ handshake: { auth: {} } }, (error) => { authError = error; });
  assert.equal(authError.message, "Authentication required");
  assert.equal(calls.userFind.length, 0);
});

test("socket authentication finds the registered profile by Firebase UID", async () => {
  const io = createIO();
  registerSocketHandlers(io, { userRoom: () => "user:test" });
  const socket = createSocket();
  let authError;
  await io.middlewares[0](socket, (error) => { authError = error; });
  assert.equal(authError, undefined);
  assert.deepEqual(calls.userFind, [[{ firebaseUid: "firebase-user" }]]);
  assert.equal(socket.user, profileResult);
  assert.equal(socket.auth, verifiedClaims);
});

test("socket authentication falls back to normalized email for a legacy profile", async () => {
  profileResults = [null, profileResult];
  const io = createIO();
  registerSocketHandlers(io, { userRoom: () => "user:test" });
  const socket = createSocket();
  let authError;
  await io.middlewares[0](socket, (error) => { authError = error; });
  assert.equal(authError, undefined);
  assert.deepEqual(calls.userFind, [[{ firebaseUid: "firebase-user" }], [{ email: "person@example.com" }]]);
});

test("socket authentication rejects an email profile linked to another Firebase UID", async () => {
  profileResults = [null, { _id: userId, firebaseUid: "another-user" }];
  const io = createIO();
  registerSocketHandlers(io, { userRoom: () => "user:test" });
  let authError;
  await io.middlewares[0](createSocket(), (error) => { authError = error; });
  assert.equal(authError.message, "User profile not found");
});

test("socket authentication rejects a valid identity without an application profile", async () => {
  profileResult = null;
  const io = createIO();
  registerSocketHandlers(io, { userRoom: () => "user:test" });
  let authError;
  await io.middlewares[0](createSocket(), (error) => { authError = error; });
  assert.equal(authError.message, "User profile not found");
});

test("connection joins the authenticated user's private room", async () => {
  const { socket } = await setupConnectedSocket();
  assert.deepEqual(socket.joined, [`user:${userId}`]);
});

test("submit_keyword forwards normalized text and optional picker date and time", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.submit_keyword({ userId, query: "  quiet   forest\nwalk ", date: "2028-02-29", time: "14:30" });
  assert.equal(calls.starts.length, 1);
  assert.equal(calls.starts[0][0], userId);
  assert.equal(calls.starts[0][1], "quiet forest walk");
  assert.equal(calls.starts[0][2], socket);
  assert.deepEqual(calls.starts[0][3], { date: "2028-02-29", time: "14:30" });
});

test("submit_keyword keeps date and time independently optional for existing screens", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.submit_keyword({ userId, query: "walk", date: "2028-02-29" });
  await socket.handlers.submit_keyword({ userId, query: "walk", time: "14:30" });
  await socket.handlers.submit_keyword({ userId, query: "walk" });
  assert.deepEqual(calls.starts.map((args) => args[3]), [
    { date: "2028-02-29", time: null },
    { date: null, time: "14:30" },
    { date: null, time: null },
  ]);
});

test("submit_keyword rejects unimplemented local filters and other unknown fields before replacing a search", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.submit_keyword({ userId, query: "existing search" });
  for (const extra of [
    { cityId: "aaaaaaaaaaaaaaaaaaaaaaaa" },
    { attractionId: "bbbbbbbbbbbbbbbbbbbbbbbb" },
    { searchScope: "city" },
    { location: { latitude: 0, longitude: 0 } },
  ]) {
    await socket.handlers.submit_keyword({ userId, query: "hikes", ...extra });
  }
  assert.equal(calls.starts.length, 1);
  assert.equal(calls.starts[0][1], "existing search");
  assert.deepEqual(socket.emitted, Array.from({ length: 4 }, () => ({
    event: "error",
    payload: { code: "UNSUPPORTED_SEARCH_FIELD", message: "This search option is not supported yet." },
  })));
});

test("submit_keyword rejects malformed request bodies without changing an active search", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.submit_keyword({ userId, query: "existing search" });
  await socket.handlers.submit_keyword(null);
  await socket.handlers.submit_keyword([]);
  assert.equal(calls.starts.length, 1);
  assert.deepEqual(socket.emitted, Array.from({ length: 2 }, () => ({
    event: "error",
    payload: { code: "INVALID_SEARCH_REQUEST", message: "Invalid search request." },
  })));
});

test("submit_keyword rejects malformed date or time before starting search", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.submit_keyword({ userId, query: "walk", date: "2027-02-29" });
  await socket.handlers.submit_keyword({ userId, query: "walk", time: "24:00" });
  assert.equal(calls.starts.length, 0);
  assert.deepEqual(socket.emitted, [
    { event: "error", payload: { message: "Invalid date. Use YYYY-MM-DD." } },
    { event: "error", payload: { message: "Invalid time. Use HH:mm." } },
  ]);
});

test("submit_keyword rejects attempts to search as another user", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.submit_keyword({ userId: chatId, query: "query" });
  assert.deepEqual(socket.emitted, [{ event: "error", payload: { message: "You can only search as yourself." } }]);
  assert.equal(calls.starts.length, 0);
});

test("joinChat joins only existing chats that include the authenticated user", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.joinChat({ chatId });
  assert.deepEqual(calls.chatExists, [[{ _id: chatId, participants: socket.user._id }]]);
  assert.deepEqual(socket.joined, [`user:${userId}`, chatId]);
  chatExistsResult = null;
  await socket.handlers.joinChat({ chatId: userId });
  assert.deepEqual(socket.joined, [`user:${userId}`, chatId]);
});

test("sendMessage persists trimmed content and broadcasts only after participant check", async () => {
  const { io, socket } = await setupConnectedSocket();
  await socket.handlers.sendMessage({ chatId, message: { sender: userId, content: "  hello there  " } });
  assert.deepEqual(calls.savedMessages, [[chatId, { sender: userId, content: "hello there", readBy: [userId] }]]);
  assert.deepEqual(io.roomEvents, [{ room: chatId, event: "receiveMessage", payload: { content: "hello" } }]);
  assert.deepEqual(io.outgoing, [{ event: "updateUnreadCounts", payload: undefined }]);
});

test("sendMessage ignores messages that claim a different sender", async () => {
  const { io, socket } = await setupConnectedSocket();
  await socket.handlers.sendMessage({ chatId, message: { sender: chatId, content: "spoofed" } });
  assert.equal(calls.chatExists.length, 0);
  assert.equal(calls.savedMessages.length, 0);
  assert.equal(io.roomEvents.length, 0);
});

test("cancel_search cleans only the authenticated user's valid search", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.cancel_search({ userId: chatId });
  await socket.handlers.cancel_search({ userId: "invalid" });
  assert.equal(calls.cleanups.length, 0);
  await socket.handlers.cancel_search({ userId });
  assert.deepEqual(calls.cleanups, [[userId]]);
});

test("leaveChat leaves a valid chat room and ignores a malformed ID", async () => {
  const { socket } = await setupConnectedSocket();
  socket.handlers.leaveChat({ chatId: "invalid" });
  socket.handlers.leaveChat({ chatId });
  assert.deepEqual(socket.left, [chatId]);
});

test("markAsRead updates only a participant's chat and refreshes unread counts", async () => {
  const { io, socket } = await setupConnectedSocket();
  await socket.handlers.markAsRead({ chatId, userId });
  assert.deepEqual(calls.updates, [[
    { _id: chatId, participants: socket.user._id },
    { $addToSet: { "messages.$[].readBy": userId } },
  ]]);
  assert.deepEqual(io.outgoing, [{ event: "updateUnreadCounts", payload: undefined }]);
});

test("markAsRead ignores a different user's ID", async () => {
  const { io, socket } = await setupConnectedSocket();
  await socket.handlers.markAsRead({ chatId, userId: chatId });
  assert.equal(calls.updates.length, 0);
  assert.equal(io.outgoing.length, 0);
});

test("clearMessages clears only the participant's chat", async () => {
  const { io, socket } = await setupConnectedSocket();
  await socket.handlers.clearMessages({ chatId });
  assert.deepEqual(calls.updates, [[
    { _id: chatId, participants: socket.user._id },
    { $set: { messages: [] } },
  ]]);
  assert.deepEqual(io.outgoing, [{ event: "messagesCleared", payload: undefined }]);
});

test("submit_keyword limits a socket to ten searches per window", async () => {
  const { socket } = await setupConnectedSocket();
  for (let attempt = 0; attempt < 11; attempt++) {
    await socket.handlers.submit_keyword({ userId, query: "forest" });
  }
  assert.equal(calls.starts.length, 10);
  assert.deepEqual(socket.emitted, [{ event: "error", payload: { message: "Too many searches; try again later." } }]);
});

test("sendMessage rejects messages beyond the schema limit and non-string content", async () => {
  const { io, socket } = await setupConnectedSocket();
  await socket.handlers.sendMessage({ chatId, message: { sender: userId, content: "x".repeat(5001) } });
  await socket.handlers.sendMessage({ chatId, message: { sender: userId, content: { text: "bad" } } });
  assert.equal(calls.chatExists.length, 0);
  assert.equal(calls.savedMessages.length, 0);
  assert.equal(io.roomEvents.length, 0);
});

test("sendMessage accepts content at the 5,000-character boundary", async () => {
  const { socket } = await setupConnectedSocket();
  await socket.handlers.sendMessage({ chatId, message: { sender: userId, content: "x".repeat(5000) } });
  assert.equal(calls.savedMessages.length, 1);
  assert.equal(calls.savedMessages[0][1].content.length, 5000);
});

test("submit_keyword validates a zoned schedule before starting search", async () => {
  const { socket } = await setupConnectedSocket();
  const valid = { userId, query: "walk", date: "2028-01-15", time: "20:00", timeZone: "America/New_York", utcOffsetMinutes: -300 };
  await socket.handlers.submit_keyword(valid);
  assert.deepEqual(calls.starts[0][3], { date: valid.date, time: valid.time, timeZone: valid.timeZone, utcOffsetMinutes: valid.utcOffsetMinutes });
  await socket.handlers.submit_keyword({ ...valid, utcOffsetMinutes: 480 });
  await socket.handlers.submit_keyword({ ...valid, time: undefined });
  await socket.handlers.submit_keyword({ ...valid, timeZone: "Invalid/Zone" });
  assert.equal(calls.starts.length, 1);
  assert.equal(socket.emitted.length, 3);
  assert.ok(socket.emitted.every((event) => event.name === "error" || event.event === "error"));
});
