import jwt from 'jsonwebtoken';
import { Project } from '../models/index.js';
export const auth = (req, res, next) => {
  try { req.userId = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), process.env.JWT_SECRET).id; next(); }
  catch { res.status(401).json({ message: 'Please log in again' }); }
};
// Returns project if user is a member, else null
export const memberProject = (projectId, userId) => Project.findOne({ _id: projectId, 'members.user': userId });
