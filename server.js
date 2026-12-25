const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static("public"));

const rooms = new Map();
const code = () => Math.random().toString(36).slice(2, 6).toUpperCase();

function safeRoom(roomCode) { return rooms.get(String(roomCode || "").toUpperCase()); }
function snapshot(room) {
  return {
    code: room.code,
    players: [...room.players.values()].map(p => ({id:p.id, name:p.name, score:p.score})),
    board: room.board, round: room.round, current: room.current,
    phase: room.phase, answerer: room.answerer,
    question: room.question, answer: room.answer,
    used: room.used, failed: room.failed
  };
}
function sendRoom(room) { io.to(room.code).emit("state", snapshot(room)); }

io.on("connection", socket => {
  socket.on("host:create", ({name}, cb) => {
    let roomCode;
    do { roomCode = code(); } while (rooms.has(roomCode));
    const room = {
      code: roomCode, host: socket.id, players: new Map(), round: 1,
      board: Array.from({length:3}, (_,r) => Array.from({length:5}, (_,c) => ({
        category: `Категория ${c+1}`, questions: Array.from({length:5}, (_,q) => ({
          value: [100,200,300,400,500][q] * (r+1),
          text: "", answer: "", questionMedia: "", answerMedia: ""
        }))
      }))),
      current: null, phase:"board", answerer:null, question:"", answer:"",
      used:[], failed:[]
    };
    rooms.set(roomCode, room); socket.join(roomCode);
    cb({ok:true, code:roomCode}); sendRoom(room);
  });

  socket.on("host:join", ({code:roomCode}, cb) => {
    const room = safeRoom(roomCode);
    if (!room) return cb({ok:false, error:"Комната не найдена"});
    room.host = socket.id; socket.join(room.code); cb({ok:true}); sendRoom(room);
  });

  socket.on("tv:join", ({code:roomCode}, cb) => {
    const room = safeRoom(roomCode);
    if (!room) return cb({ok:false, error:"Комната не найдена"});
    socket.join(room.code); cb({ok:true}); sendRoom(room);
  });

  socket.on("player:join", ({code:roomCode, name}, cb) => {
    const room = safeRoom(roomCode);
    if (!room) return cb({ok:false, error:"Комната не найдена"});
    const player = {id:socket.id, name:String(name||"Игрок").slice(0,24), score:0};
    room.players.set(socket.id, player); socket.join(room.code);
    cb({ok:true, id:socket.id}); sendRoom(room);
  });

  socket.on("host:editBoard", ({code:roomCode, board}) => {
    const room = safeRoom(roomCode); if (!room || room.host !== socket.id) return;
    if (Array.isArray(board) && board.length === 3) room.board = board;
    sendRoom(room);
  });

  socket.on("host:openQuestion", ({code:roomCode, round, category, questionIndex}) => {
    const room = safeRoom(roomCode); if (!room || room.host !== socket.id) return;
    const q = room.board[round-1]?.[category]?.questions?.[questionIndex];
    if (!q) return;
    room.round = round; room.current = {round,category,questionIndex};
    room.question = q.text || "Ведущий ещё не добавил вопрос";
    room.answer = q.answer || "";
    room.phase = "question"; room.answerer = null; room.failed = [];
    const key = `${round}-${category}-${questionIndex}`;
    if (!room.used.includes(key)) room.used.push(key);
    sendRoom(room);
  });

  socket.on("player:buzz", ({code:roomCode}, cb) => {
    const room = safeRoom(roomCode);
    if (!room || room.phase !== "question" || room.answerer) return cb?.({ok:false});
    if (room.failed.includes(socket.id) || !room.players.has(socket.id)) return cb?.({ok:false});
    room.answerer = socket.id; room.phase = "answering"; cb?.({ok:true}); sendRoom(room);
  });

  socket.on("host:showAnswer", ({code:roomCode}) => {
    const room = safeRoom(roomCode); if (!room || room.host !== socket.id) return;
    room.phase = "showAnswer"; sendRoom(room);
  });

  socket.on("host:judge", ({code:roomCode, correct}) => {
    const room = safeRoom(roomCode); if (!room || room.host !== socket.id || !room.current || !room.answerer) return;
    const p = room.players.get(room.answerer);
    const q = room.board[room.current.round-1][room.current.category].questions[room.current.questionIndex];
    if (p) p.score += correct ? Number(q.value) : -Number(q.value);
    if (!correct) {
      room.failed.push(room.answerer); room.answerer = null; room.phase = "question";
    } else {
      room.phase = "board"; room.answerer = null; room.current = null;
    }
    sendRoom(room);
  });

  socket.on("host:backToBoard", ({code:roomCode}) => {
    const room = safeRoom(roomCode); if (!room || room.host !== socket.id) return;
    room.phase="board"; room.answerer=null; room.current=null; sendRoom(room);
  });

  socket.on("disconnect", () => {
    for (const room of rooms.values()) {
      if (room.players.delete(socket.id)) sendRoom(room);
    }
  });
});

const port = process.env.PORT || 3000;
server.listen(port, "0.0.0.0", () => console.log(`SVOYAK listening on ${port}`));
