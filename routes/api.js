import { Router } from 'express';
import { User, Project, Task, Comment, Notification } from '../models/index.js';
import { auth, memberProject } from '../middleware/auth.js';
const r = Router();
r.use(auth);
const emit = (req, projectId, evt) => req.app.get('io').to(String(projectId)).emit(evt, { projectId });
const notify = async (req, user, text, link) => {
  if (!user || String(user) === req.userId) return;
  const n = await Notification.create({ user, text, link });
  req.app.get('io').to('user:' + user).emit('notification', n);
};

r.get('/users', async (req, res) => {
  const q = req.query.q ? { name: new RegExp(req.query.q, 'i') } : {};
  res.json(await User.find(q).select('name email avatar role').limit(50));
});
r.put('/users/profile', async (req, res) => {
  const { name, avatar } = req.body;
  res.json(await User.findByIdAndUpdate(req.userId, { name, avatar }, { new: true, runValidators: true }).select('-password'));
});

// Projects
r.get('/projects', async (req, res) => {
  const projects = await Project.find({ 'members.user': req.userId }).populate('members.user', 'name avatar').lean();
  for (const p of projects) {
    const t = await Task.find({ project: p._id }).select('status');
    p.taskCount = t.length; p.progress = t.length ? Math.round(100 * t.filter((x) => x.status === 'completed').length / t.length) : 0;
  }
  res.json(projects);
});
r.post('/projects', async (req, res) => {
  if (!req.body.name) return res.status(400).json({ message: 'Project name is required' });
  const { name, description, priority, deadline } = req.body;
  res.status(201).json(await Project.create({ name, description, priority, deadline, owner: req.userId, members: [{ user: req.userId, role: 'admin' }] }));
});
r.get('/projects/:id', async (req, res) => {
  const p = await memberProject(req.params.id, req.userId).populate('members.user', 'name email avatar');
  p ? res.json(p) : res.status(404).json({ message: 'Project not found' });
});
r.put('/projects/:id', async (req, res) => {
  const p = await memberProject(req.params.id, req.userId);
  if (!p) return res.status(404).json({ message: 'Project not found' });
  const me = p.members.find((m) => String(m.user) === req.userId);
  if (me.role === 'member') return res.status(403).json({ message: 'Only admins and managers can edit projects' });
  const { name, description, priority, deadline, addMember } = req.body;
  Object.assign(p, Object.fromEntries(Object.entries({ name, description, priority, deadline }).filter(([, v]) => v !== undefined)));
  if (addMember && !p.members.some((m) => String(m.user) === addMember.user)) {
    p.members.push({ user: addMember.user, role: addMember.role || 'member' });
    await notify(req, addMember.user, `You were added to "${p.name}"`, `/projects/${p._id}`);
  }
  res.json(await p.save());
});
r.delete('/projects/:id', async (req, res) => {
  const p = await Project.findOneAndDelete({ _id: req.params.id, owner: req.userId });
  if (!p) return res.status(403).json({ message: 'Only the owner can delete a project' });
  await Task.deleteMany({ project: p._id });
  res.json({ ok: true });
});

// Tasks
r.get('/tasks', async (req, res) => {
  const mine = (await Project.find({ 'members.user': req.userId }).select('_id')).map((p) => p._id);
  const { project, status, priority, assignee, q } = req.query;
  const f = { project: project ? { $in: mine.filter((id) => String(id) === project) } : { $in: mine } };
  if (status) f.status = status; if (priority) f.priority = priority; if (assignee) f.assignee = assignee;
  if (q) f.title = new RegExp(q, 'i');
  res.json(await Task.find(f).populate('assignee', 'name avatar').sort('dueDate'));
});
r.post('/tasks', async (req, res) => {
  const { title, project } = req.body;
  if (!title || !(await memberProject(project, req.userId))) return res.status(400).json({ message: 'A title and one of your projects are required' });
  const t = await Task.create({ ...req.body, creator: req.userId });
  await notify(req, t.assignee, `New task assigned: ${t.title}`, `/projects/${project}`);
  emit(req, project, 'task:changed');
  res.status(201).json(t);
});
r.get('/tasks/:id', async (req, res) => {
  const t = await Task.findById(req.params.id).populate('assignee', 'name avatar');
  t && (await memberProject(t.project, req.userId)) ? res.json(t) : res.status(404).json({ message: 'Task not found' });
});
r.put('/tasks/:id', async (req, res) => {
  const t = await Task.findById(req.params.id);
  if (!t || !(await memberProject(t.project, req.userId))) return res.status(404).json({ message: 'Task not found' });
  const { title, description, status, priority, dueDate, labels, checklist, assignee } = req.body;
  const prevAssignee = String(t.assignee), prevStatus = t.status;
  Object.assign(t, Object.fromEntries(Object.entries({ title, description, status, priority, dueDate, labels, checklist, assignee }).filter(([, v]) => v !== undefined)));
  await t.save();
  if (assignee && assignee !== prevAssignee) await notify(req, assignee, `New task assigned: ${t.title}`, `/projects/${t.project}`);
  if (status && status !== prevStatus) await notify(req, t.assignee, `"${t.title}" moved to ${status.replace('_', ' ')}`, `/projects/${t.project}`);
  emit(req, t.project, 'task:changed');
  res.json(t);
});
r.delete('/tasks/:id', async (req, res) => {
  const t = await Task.findById(req.params.id);
  if (!t || !(await memberProject(t.project, req.userId))) return res.status(404).json({ message: 'Task not found' });
  await t.deleteOne(); await Comment.deleteMany({ task: t._id });
  emit(req, t.project, 'task:changed');
  res.json({ ok: true });
});

// Comments
r.get('/tasks/:taskId/comments', async (req, res) => {
  const t = await Task.findById(req.params.taskId);
  if (!t || !(await memberProject(t.project, req.userId))) return res.status(404).json({ message: 'Task not found' });
  res.json(await Comment.find({ task: t._id }).populate('author', 'name avatar').sort('createdAt'));
});
r.post('/tasks/:taskId/comments', async (req, res) => {
  const t = await Task.findById(req.params.taskId);
  if (!t || !(await memberProject(t.project, req.userId))) return res.status(404).json({ message: 'Task not found' });
  if (!req.body.text?.trim()) return res.status(400).json({ message: 'Write a comment first' });
  const c = await (await Comment.create({ task: t._id, author: req.userId, text: req.body.text })).populate('author', 'name avatar');
  await notify(req, t.assignee, `New comment on "${t.title}"`, `/projects/${t.project}`);
  req.app.get('io').to(String(t.project)).emit('comment:new', c);
  res.status(201).json(c);
});
r.delete('/comments/:id', async (req, res) => {
  const c = await Comment.findOneAndDelete({ _id: req.params.id, author: req.userId });
  c ? res.json({ ok: true }) : res.status(403).json({ message: 'You can only delete your own comments' });
});

// Notifications
r.get('/notifications', async (req, res) => res.json(await Notification.find({ user: req.userId }).sort('-createdAt').limit(50)));
r.put('/notifications/read-all', async (req, res) => { await Notification.updateMany({ user: req.userId }, { read: true }); res.json({ ok: true }); });
r.put('/notifications/:id/read', async (req, res) => res.json(await Notification.findOneAndUpdate({ _id: req.params.id, user: req.userId }, { read: true }, { new: true })));

// Dashboard
r.get('/dashboard', async (req, res) => {
  const ids = (await Project.find({ 'members.user': req.userId }).select('_id')).map((p) => p._id);
  const tasks = await Task.find({ project: { $in: ids } }).populate('project', 'name');
  const mine = tasks.filter((t) => String(t.assignee) === req.userId), now = new Date();
  const done = (t) => t.status === 'completed';
  const byStatus = ['backlog', 'todo', 'in_progress', 'in_review', 'completed'].map((s) => ({ status: s, count: tasks.filter((t) => t.status === s).length }));
  res.json({ projects: ids.length, assigned: mine.length, completed: mine.filter(done).length, pending: mine.filter((t) => !done(t)).length,
    overdue: mine.filter((t) => !done(t) && t.dueDate < now).length, byStatus,
    upcoming: mine.filter((t) => !done(t) && t.dueDate >= now).sort((a, b) => a.dueDate - b.dueDate).slice(0, 5) });
});
export default r;
