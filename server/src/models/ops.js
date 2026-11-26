import mongoose from 'mongoose';
const { Schema } = mongoose;
const ref = (model, extra = {}) => ({ type: Schema.Types.ObjectId, ref: model, ...extra });

export const ALERT_TYPES = ['threshold', 'spike', 'night_usage', 'leak'];

const thresholdSchema = new Schema({
  community: ref('Community', { required: true }),
  utility: { type: String, enum: ['electricity', 'water'], required: true },
  scope: { type: String, enum: ['community', 'building', 'meter'], required: true },
  building: ref('Building', { default: null }),
  meter: ref('Meter', { default: null }),
  dailyLimit: { type: Number, required: true, min: 0.001 },
}, { timestamps: true });
thresholdSchema.index({ community: 1, utility: 1, scope: 1, building: 1, meter: 1 }, { unique: true });

const alertSchema = new Schema({
  community: ref('Community', { required: true }),
  meter: ref('Meter', { required: true }),
  building: ref('Building', { required: true }),
  utility: { type: String, enum: ['electricity', 'water'], required: true },
  type: { type: String, enum: ALERT_TYPES, required: true },
  severity: { type: String, enum: ['info', 'warning', 'critical'], required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  details: Schema.Types.Mixed,
  occurredAt: { type: Date, required: true },
  dedupeKey: { type: String, required: true },
  status: { type: String, enum: ['open', 'acknowledged', 'resolved'], default: 'open' },
  handledBy: ref('User', { default: null }),
  handledAt: Date,
}, { timestamps: true });
alertSchema.index({ community: 1, dedupeKey: 1 }, { unique: true });
alertSchema.index({ community: 1, status: 1, occurredAt: -1 });
alertSchema.index({ meter: 1, occurredAt: -1 });

const notificationSchema = new Schema({
  community: ref('Community', { required: true }),
  user: ref('User', { required: true }),
  kind: { type: String, enum: ['alert', 'reminder', 'target', 'challenge', 'system'], required: true },
  severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
  title: { type: String, required: true, maxlength: 160 },
  message: { type: String, maxlength: 500 },
  link: { type: String, maxlength: 100 },
  dedupeKey: { type: String },
  readAt: { type: Date, default: null },
}, { timestamps: true });
notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ user: 1, readAt: 1 });
notificationSchema.index({ user: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 });

const targetSchema = new Schema({
  community: ref('Community', { required: true }),
  name: { type: String, required: true, trim: true, maxlength: 100 },
  utility: { type: String, enum: ['electricity', 'water'], required: true },
  building: ref('Building', { default: null }), // null = whole community
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  baseline: { type: Number, required: true, min: 0.001 }, // usage for the whole period that the saving is measured against
  baselineSource: { type: String, enum: ['manual', 'previous_period'], default: 'manual' },
  reductionPercent: { type: Number, required: true, min: 1, max: 90 },
  createdBy: ref('User'),
}, { timestamps: true });
targetSchema.index({ community: 1, endDate: -1 });

const challengeSchema = new Schema({
  community: ref('Community', { required: true }),
  title: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, maxlength: 300 },
  utility: { type: String, enum: ['electricity', 'water'], required: true },
  groupBy: { type: String, enum: ['building', 'floor'], required: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  createdBy: ref('User'),
}, { timestamps: true });
challengeSchema.index({ community: 1, endDate: -1 });

export const Threshold = mongoose.model('Threshold', thresholdSchema);
export const Alert = mongoose.model('Alert', alertSchema);
export const Notification = mongoose.model('Notification', notificationSchema);
export const Target = mongoose.model('Target', targetSchema);
export const Challenge = mongoose.model('Challenge', challengeSchema);
