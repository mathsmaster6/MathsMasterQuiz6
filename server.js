const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public")));

const games = {}; // pin -> { host, players, questions, currentIndex, inProgress }

function generatePin() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

// Simple Year 6 NSW maths question generator (placeholder AI)
function generateQuestions(topic = "fractions", count = 10) {
  const questions = [];

  for (let i = 0; i < count; i++) {
    if (topic === "fractions") {
      const a = Math.floor(1 + Math.random() * 5);
      const b = Math.floor(1 + Math.random() * 5);
      const denom = 4;
      const correct = (a + b) + "/" + denom;
      const opts = [
        correct,
        (a + b + 1) + "/" + denom,
        (a + b - 1) + "/" + denom,
        (a + b) + "/" + (denom + 2)
      ];
      shuffle(opts);
      questions.push({
        text: `What is ${a}/${denom} + ${b}/${denom}?`,
        options: opts,
        correctIndex: opts.indexOf(correct),
        topic: "Fractions (MA3-7NA)"
      });
    } else if (topic === "operations") {
      const a = Math.floor(5 + Math.random() * 20);
      const b = Math.floor(2 + Math.random() * 10);
      const correct = a * b;
      const opts = [
        correct,
        correct + 2,
        correct - 3,
        correct + 5
      ];
      shuffle(opts);
      questions.push({
        text: `What is ${a} × ${b}?`,
        options: opts.map(String),
        correctIndex: opts.indexOf(correct),
        topic: "Multiplication (MA3-6NA)"
      });
    } else {
      const a = Math.floor(10 + Math.random() * 40);
      const b = Math.floor(5 + Math.random() * 20);
      const correct = a + b;
      const opts = [
        correct,
        correct + 1,
        correct - 2,
        correct + 5
      ];
      shuffle(opts);
      questions.push({
        text: `What is ${a} + ${b}?`,
        options: opts.map(String),
        correctIndex: opts.indexOf(correct),
        topic: "Number (MA3-4NA)"
      });
    }
  }

  return questions;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

io.on("connection", (socket) => {
  // Teacher creates game
  socket.on("createGame", ({ topic, count }) => {
    const pin = generatePin();
    const questions = generateQuestions(topic, count || 10);

    games[pin] = {
      host: socket.id,
      players: {}, // socketId -> { name, score }
      questions,
      currentIndex: -1,
      inProgress: false
    };

    socket.join(pin);
    socket.emit("gameCreated", { pin });
  });

  // Student joins game
  socket.on("joinGame", ({ pin, name }) => {
    const game = games[pin];
    if (!game) {
      socket.emit("errorMessage", "Invalid PIN");
      return;
    }

    game.players[socket.id] = {
      name,
      score: 0,
      answered: false,
      lastAnswerCorrect: null
    };

    socket.join(pin);
    io.to(game.host).emit("playerJoined", game.players);
    socket.emit("joinedSuccess");
  });

  // Teacher starts game / next question
  socket.on("startNextQuestion", ({ pin }) => {
    const game = games[pin];
    if (!game) return;
    if (socket.id !== game.host) return;

    game.currentIndex++;
    if (game.currentIndex >= game.questions.length) {
      // Game over
      const leaderboard = buildLeaderboard(game.players);
      io.to(pin).emit("gameOver", { leaderboard });
      return;
    }

    game.inProgress = true;
    // reset answered flags
    Object.values(game.players).forEach(p => {
      p.answered = false;
      p.lastAnswerCorrect = null;
    });

    const q = game.questions[game.currentIndex];
    io.to(pin).emit("question", {
      index: game.currentIndex + 1,
      total: game.questions.length,
      text: q.text,
      options: q.options,
      topic: q.topic,
      timeLimit: 15
    });
  });

  // Student submits answer
  socket.on("submitAnswer", ({ pin, answerIndex, timeTaken }) => {
    const game = games[pin];
    if (!game || !game.inProgress) return;

    const player = game.players[socket.id];
    if (!player || player.answered) return;

    const q = game.questions[game.currentIndex];
    const correct = q.correctIndex === answerIndex;

    player.answered = true;
    player.lastAnswerCorrect = correct;

    if (correct) {
      const base = 700;
      const bonus = Math.max(0, 300 - Math.floor(timeTaken * 20));
      player.score += base + bonus;
    }

    // If all players answered, send leaderboard
    const allAnswered = Object.values(game.players).every(p => p.answered);
    if (allAnswered) {
      game.inProgress = false;
      const leaderboard = buildLeaderboard(game.players);
      io.to(pin).emit("leaderboard", { leaderboard });
    }
  });

  socket.on("requestLeaderboard", ({ pin }) => {
    const game = games[pin];
    if (!game) return;
    const leaderboard = buildLeaderboard(game.players);
    io.to(pin).emit("leaderboard", { leaderboard });
  });

  socket.on("disconnect", () => {
    // Clean up: remove player from any game
    for (const pin of Object.keys(games)) {
      const game = games[pin];
      if (game.host === socket.id) {
        // End game for everyone
        io.to(pin).emit("errorMessage", "Host disconnected. Game ended.");
        delete games[pin];
      } else if (game.players[socket.id]) {
        delete game.players[socket.id];
        io.to(game.host).emit("playerJoined", game.players);
      }
    }
  });
});

function buildLeaderboard(players) {
  return Object.values(players)
    .map(p => ({ name: p.name, score: p.score, lastAnswerCorrect: p.lastAnswerCorrect }))
    .sort((a, b) => b.score - a.score);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log("MathsMaster 6 NSW running on port " + PORT);
});