import mongoose from 'mongoose';
const { Schema } = mongoose;

export const ROLES = ['resident', 'manager', 'admin'];

const userSchema = new Schema({
  community: { type: Schema.Types.ObjectId, ref: 'Community', required: true, index: true },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true, maxlength: 254, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ROLES, default: 'resident' },
  unit: { type: Schema.Types.ObjectId, ref: 'Unit', default: null },
  buildings: [{ type: Schema.Types.ObjectId, ref: 'Building' }], // managers: empty = all buildings
  active: { type: Boolean, default: true },
  theme: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
  failedLogins: { type: Number, default: 0, select: false },
  lockUntil: { type: Date, select: false },
  refreshTokens: { type: [{ _id: false, hash: String, expiresAt: Date }], select: false, default: [] },
}, { timestamps: true });

export const User = mongoose.model('User', userSchema);
