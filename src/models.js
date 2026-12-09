import mongoose from 'mongoose';
const { Schema, model } = mongoose;
const ref = (r) => ({ type: Schema.Types.ObjectId, ref: r, required: true });
const text = (max) => ({ type: String, required: true, trim: true, maxlength: max });
const make = (name, def) => model(name, new Schema(def, { timestamps: true }));
export const STATUSES = ['Backlog','To Do','In Progress','In Review','Completed'];
export const User = make('User', { name: text(60), email: { ...text(120), unique: true, lowercase: true }, password: { type: String, required: true, select: false } });
export const Project = make('Project', { name: text(100), owner: ref('User'), members: [ref('User')] });
export const Task = make('Task', { project: ref('Project'), title: text(150), description: { type: String, maxlength: 2000 },
  status: { type: String, enum: STATUSES, default: 'Backlog' }, priority: { type: String, enum: ['Low','Medium','High'], default: 'Medium' },
  dueDate: Date, assignee: { type: Schema.Types.ObjectId, ref: 'User' } });
export const Comment = make('Comment', { task: ref('Task'), author: ref('User'), body: text(1000) });
