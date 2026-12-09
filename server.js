import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import http from 'http';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import authRoutes from './routes/auth.js';
import api from './routes/api.js';
import { Project } from './models/index.js';

process.env.JWT_SECRET ||= 'dev-secret-change-me';
process.env.MONGO_URI ||= 'mongodb://127.0.0.1:27017/taskflow';
const allow = (o, cb) => cb(null, !o || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o) || o === process.env.CLIENT_URL);
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: allow } });
app.set('io', io);
app.use(cors({ origin: allow }), express.json());
app.use('/api/auth', authRoutes);
app.use('/api', api);
app.use((err, req, res, next) => { console.error(err); res.status(err.name === 'ValidationError' ? 400 : 500).json({ message: err.message || 'Server error' }); });

const online = new Set();
io.use((s, next) => { try { s.userId = jwt.verify(s.handshake.auth.token, process.env.JWT_SECRET).id; next(); } catch { next(new Error('unauthorized')); } });
io.on('connection', async (s) => {
  s.join('user:' + s.userId); online.add(s.userId); io.emit('presence', [...online]);
  (await Project.find({ 'members.user': s.userId }).select('_id')).forEach((p) => s.join(String(p._id)));
  s.on('disconnect', () => { online.delete(s.userId); io.emit('presence', [...online]); });
});
// Express 4 doesn't catch async errors; patch via wrapper
for (const layer of api.stack) if (layer.route) layer.route.stack.forEach((l) => { const f = l.handle; l.handle = (q, r, n) => Promise.resolve(f(q, r, n)).catch(n); });
for (const layer of authRoutes.stack) if (layer.route) layer.route.stack.forEach((l) => { const f = l.handle; l.handle = (q, r, n) => Promise.resolve(f(q, r, n)).catch(n); });

mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 })
  .then(() => server.listen(process.env.PORT || 3000, () => console.log('TaskFlow API running on http://localhost:' + (process.env.PORT || 3000))))
  .catch((e) => { console.error('\nCould not connect to MongoDB at ' + process.env.MONGO_URI + '\n' + e.message + '\nStart MongoDB, or put your Atlas connection string in backend/.env as MONGO_URI.\n'); process.exit(1); });
