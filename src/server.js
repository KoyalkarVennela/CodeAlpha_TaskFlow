import express from 'express';
import cors from 'cors';
import http from 'http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { User, Project, Task, Comment } from './models.js';
import samples from '../../database/sampleData.js';

const { MONGO_URI, JWT_SECRET, CLIENT_URL, PORT = 3000 } = process.env;
if (!MONGO_URI || !JWT_SECRET) throw new Error('Set MONGO_URI and JWT_SECRET');
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: CLIENT_URL } });
app.use(cors({ origin: CLIENT_URL }), express.json({ limit: '50kb' }));

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const verify = (t) => jwt.verify(t, JWT_SECRET).id;
const session = (u) => ({ token: jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: '7d' }), user: { _id: u.id, name: u.name, email: u.email } });
const notify = (p) => p.members.forEach((m) => io.to(String(m._id || m)).emit('changed'));
io.use((s, next) => { try { s.join(verify(s.handshake.auth.token)); next(); } catch { next(new Error('Unauthorized')); } });

async function seed(user) {
  for (const s of samples) {
    const project = await Project.create({ name: s.name, owner: user._id, members: [user._id] });
    await Task.insertMany(s.tasks.map((title, i) => ({ project: project._id, title, assignee: user._id,
      description: `Objective: ${title.toLowerCase()}, then apply it in a small exercise.`,
      status: i === 0 ? 'In Progress' : i < 3 ? 'To Do' : 'Backlog', priority: i < 3 ? 'High' : 'Medium',
      dueDate: new Date(Date.now() + (i + 1) * 4 * 864e5) })));
  }
}
app.post('/api/auth/register', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || String(password).length < 8) fail(400, 'Enter a name, a valid email and a password of 8+ characters');
  if (await User.exists({ email: String(email).toLowerCase() })) fail(409, 'That email is already registered');
  const user = await User.create({ name, email, password: await bcrypt.hash(String(password), 12) });
  await seed(user);
  res.status(201).json(session(user));
});
app.post('/api/auth/login', async (req, res) => {
  const user = await User.findOne({ email: String(req.body.email).toLowerCase() }).select('+password');
  if (!user || !(await bcrypt.compare(String(req.body.password), user.password))) fail(401, 'Wrong email or password');
  res.json(session(user));
});

app.use('/api', (req, res, next) => {
  try { req.userId = verify(req.headers.authorization?.split(' ')[1]); next(); }
  catch { res.status(401).json({ message: 'Please log in again' }); }
});
const projectFor = async (id, userId) => (await Project.findOne({ _id: id, members: userId })) || fail(404, 'Project not found');
const taskFor = async (id, userId) => {
  const task = (await Task.findById(id)) || fail(404, 'Task not found');
  return { task, project: await projectFor(task.project, userId) };
};
const pick = (body) => Object.fromEntries(['title','description','status','priority','dueDate','assignee'].filter((k) => k in body).map((k) => [k, body[k] || null]));
const checkAssignee = (p, a) => a && !p.members.some((m) => m.equals(a)) && fail(400, 'Assignee must be a project member');

app.get('/api/auth/me', async (req, res) => res.json(await User.findById(req.userId)));
app.get('/api/projects', async (req, res) => res.json(await Project.find({ members: req.userId }).populate('members', 'name email')));
app.post('/api/projects', async (req, res) => {
  const p = await Project.create({ name: req.body.name, owner: req.userId, members: [req.userId] });
  notify(p); res.status(201).json(p);
});
app.put('/api/projects/:id', async (req, res) => {
  const p = await projectFor(req.params.id, req.userId);
  if (!p.owner.equals(req.userId)) fail(403, 'Only the owner can rename this project');
  p.name = req.body.name; await p.save(); notify(p); res.json(p);
});
app.delete('/api/projects/:id', async (req, res) => {
  const p = await projectFor(req.params.id, req.userId);
  if (!p.owner.equals(req.userId)) fail(403, 'Only the owner can delete this project');
  const ids = await Task.find({ project: p._id }).distinct('_id');
  await Comment.deleteMany({ task: { $in: ids } }); await Task.deleteMany({ project: p._id }); await p.deleteOne();
  notify(p); res.json({ ok: true });
});
app.post('/api/projects/:id/members', async (req, res) => {
  const p = await projectFor(req.params.id, req.userId);
  if (!p.owner.equals(req.userId)) fail(403, 'Only the owner can add members');
  const u = (await User.findOne({ email: String(req.body.email).toLowerCase() })) || fail(404, 'They need to register first');
  p.members.addToSet(u._id); await p.save(); notify(p); res.json(p);
});
app.get('/api/tasks', async (req, res) => {
  const ids = await Project.find({ members: req.userId }).distinct('_id');
  res.json(await Task.find({ project: { $in: ids } }).sort('dueDate'));
});
app.post('/api/tasks', async (req, res) => {
  const p = await projectFor(req.body.project, req.userId);
  const data = pick(req.body); checkAssignee(p, data.assignee);
  const task = await Task.create({ ...data, project: p._id }); notify(p); res.status(201).json(task);
});
app.put('/api/tasks/:id', async (req, res) => {
  const { task, project } = await taskFor(req.params.id, req.userId);
  const data = pick(req.body); checkAssignee(project, data.assignee);
  task.set(data); await task.save(); notify(project); res.json(task);
});
app.delete('/api/tasks/:id', async (req, res) => {
  const { task, project } = await taskFor(req.params.id, req.userId);
  await Comment.deleteMany({ task: task._id }); await task.deleteOne(); notify(project); res.json({ ok: true });
});
app.get('/api/tasks/:id/comments', async (req, res) => {
  await taskFor(req.params.id, req.userId);
  res.json(await Comment.find({ task: req.params.id }).populate('author', 'name'));
});
app.post('/api/tasks/:id/comments', async (req, res) => {
  const { task, project } = await taskFor(req.params.id, req.userId);
  const c = await Comment.create({ task: task._id, author: req.userId, body: req.body.body }); notify(project); res.status(201).json(c);
});
app.use((err, req, res, next) => {
  const status = err.status || (['ValidationError','CastError'].includes(err.name) ? 400 : 500);
  res.status(status).json({ message: status === 500 ? 'Server error' : err.message });
});
await mongoose.connect(MONGO_URI);
server.listen(PORT, () => console.log(`API on http://localhost:${PORT}`));
