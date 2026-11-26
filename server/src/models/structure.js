import mongoose from 'mongoose';
import crypto from 'node:crypto';
const { Schema } = mongoose;
const ref = (model, extra = {}) => ({ type: Schema.Types.ObjectId, ref: model, ...extra });

const buildingSchema = new Schema({
  community: ref('Community', { required: true }),
  name: { type: String, required: true, trim: true, maxlength: 80 },
  active: { type: Boolean, default: true },
}, { timestamps: true });
buildingSchema.index({ community: 1, name: 1 }, { unique: true });

const floorSchema = new Schema({
  community: ref('Community', { required: true }),
  building: ref('Building', { required: true }),
  level: { type: Number, required: true, min: -5, max: 200, validate: Number.isInteger },
  label: { type: String, trim: true, maxlength: 40 },
}, { timestamps: true });
floorSchema.index({ building: 1, level: 1 }, { unique: true });

const unitSchema = new Schema({
  community: ref('Community', { required: true }),
  building: ref('Building', { required: true }),
  floor: ref('Floor', { required: true }),
  name: { type: String, required: true, trim: true, maxlength: 60 },
}, { timestamps: true });
unitSchema.index({ floor: 1, name: 1 }, { unique: true });
unitSchema.index({ community: 1, building: 1 });

export const UTILITIES = ['electricity', 'water'];
export const UNIT_OF = { electricity: 'kWh', water: 'L' };
export const MAX_PER_READING = { electricity: 10000, water: 1_000_000 };

const meterSchema = new Schema({
  community: ref('Community', { required: true }),
  building: ref('Building', { required: true }),
  floor: ref('Floor', { default: null }),
  unit: ref('Unit', { default: null }),
  name: { type: String, required: true, trim: true, maxlength: 80 },
  serial: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  type: { type: String, enum: UTILITIES, required: true },
  unitOfMeasure: { type: String, enum: Object.values(UNIT_OF) },
  // false for aggregate/main meters so they are not double counted with their sub-meters
  countInTotals: { type: Boolean, default: true },
  readingFrequencyHours: { type: Number, min: 1, max: 24 * 366, default: null }, // enables stale-meter reminders
  ingestKeyHash: { type: String, select: false },
  ingestKeyPrefix: { type: String },
  active: { type: Boolean, default: true },
}, { timestamps: true });
meterSchema.index({ community: 1, serial: 1 }, { unique: true });
meterSchema.index({ community: 1, building: 1, type: 1 });
meterSchema.index({ unit: 1 });
meterSchema.pre('validate', function setUom() { if (this.type) this.unitOfMeasure = UNIT_OF[this.type]; });

/** Creates a device key; only the sha256 hash is stored. Format: `<meterId>.<secret>`. */
export const hashKey = (secret) => crypto.createHash('sha256').update(secret).digest('hex');
export function generateIngestKey(meterId) {
  const secret = crypto.randomBytes(24).toString('hex');
  return { key: `${meterId}.${secret}`, hash: hashKey(secret), prefix: secret.slice(0, 4) };
}

export const Building = mongoose.model('Building', buildingSchema);
export const Floor = mongoose.model('Floor', floorSchema);
export const Unit = mongoose.model('Unit', unitSchema);
export const Meter = mongoose.model('Meter', meterSchema);
