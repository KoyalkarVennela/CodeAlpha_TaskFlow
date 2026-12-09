import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User, Project, Task } from '../models/index.js';
import { auth } from '../middleware/auth.js';
import { sampleProjects } from '../../database/sampleData.js';
const r = Router();
const sign = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '7d' });
const pub = (u) => ({ _id: u._id, name: u.name, email: u.email, avatar: u.avatar, role: u.role });
const DAY = 864e5;
async function seedWorkspace(user) { // only called on registration, so never duplicates
  const have = new Set((await Project.find({ owner: user._id }).select('name')).map((p) => p.name));
  for (const p of sampleProjects) {
    if (have.has(p.name)) continue; // never duplicates
    const proj = await Project.create({ name: p.name, description: p.description, owner: user._id, members: [{ user: user._id, role: 'admin' }], deadline: new Date(Date.now() + 60 * DAY) });
    await Task.insertMany(p.tasks.map((t, i) => ({ ...t, project: proj._id, creator: user._id, assignee: user._id,
      status: i === 0 ? 'in_progress' : i < 3 ? 'todo' : 'backlog', dueDate: new Date(Date.now() + (i + 1) * 5 * DAY), labels: ['learning'] })));
  }
}
r.post('/register', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 6) return res.status(400).json({ message: 'Enter a name, a valid email and a password of 6+ characters' });
  if (await User.findOne({ email })) return res.status(409).json({ message: 'That email is already registered' });
  const user = await User.create({ name, email, password: await bcrypt.hash(password, 10) });
  await seedWorkspace(user);
  res.status(201).json({ token: sign(user), user: pub(user) });
});
r.post('/login', async (req, res) => {
  const user = await User.findOne({ email: (req.body.email || '').toLowerCase() });
  if (!user || !(await bcrypt.compare(req.body.password || '', user.password))) return res.status(401).json({ message: 'Incorrect email or password' });
  await seedWorkspace(user); // adds any sample project this account doesn't have yet
  res.json({ token: sign(user), user: pub(user) });
});
r.get('/me', auth, async (req, res) => res.json(pub(await User.findById(req.userId))));
export default r;
