import mongoose from 'mongoose';
const { Schema, model } = mongoose;
const ref = (m) => ({ type: Schema.Types.ObjectId, ref: m });
const opt = { timestamps: true };
export const User = model('User', new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  password: { type: String, required: true, minlength: 6 },
  avatar: String, role: { type: String, enum: ['admin', 'manager', 'member'], default: 'admin' },
}, opt));
export const Project = model('Project', new Schema({
  name: { type: String, required: true }, description: String, owner: ref('User'),
  members: [{ user: ref('User'), role: { type: String, enum: ['admin', 'manager', 'member'], default: 'member' } }],
  priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' }, deadline: Date,
}, opt));
export const Task = model('Task', new Schema({
  title: { type: String, required: true }, description: String, project: ref('Project'),
  assignee: ref('User'), creator: ref('User'),
  status: { type: String, enum: ['backlog', 'todo', 'in_progress', 'in_review', 'completed'], default: 'todo' },
  priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
  dueDate: Date, labels: [String], checklist: [{ text: String, done: Boolean }],
}, opt));
export const Comment = model('Comment', new Schema({ task: ref('Task'), author: ref('User'), text: { type: String, required: true } }, opt));
export const Notification = model('Notification', new Schema({ user: ref('User'), text: String, link: String, read: { type: Boolean, default: false } }, opt));
