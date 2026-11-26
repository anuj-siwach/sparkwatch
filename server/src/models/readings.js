import mongoose from 'mongoose';
const { Schema } = mongoose;

export const SOURCES = ['manual', 'csv', 'iot', 'simulated'];

/** `value` is the consumption during the interval starting at `ts` (kWh or L), not a cumulative register. */
const readingSchema = new Schema({
  community: { type: Schema.Types.ObjectId, ref: 'Community', required: true },
  meter: { type: Schema.Types.ObjectId, ref: 'Meter', required: true },
  building: { type: Schema.Types.ObjectId, ref: 'Building', required: true },
  ts: { type: Date, required: true },
  value: { type: Number, required: true, min: 0 },
  unit: { type: String, enum: ['kWh', 'L'], required: true },
  source: { type: String, enum: SOURCES, required: true },
  batch: { type: Schema.Types.ObjectId, ref: 'ImportBatch', default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  note: { type: String, maxlength: 200 },
}, { timestamps: { createdAt: true, updatedAt: false } });
readingSchema.index({ meter: 1, ts: 1 }, { unique: true });
readingSchema.index({ community: 1, building: 1, ts: 1 });
readingSchema.index({ community: 1, ts: 1 });
readingSchema.index({ batch: 1 }, { sparse: true });

const batchSchema = new Schema({
  community: { type: Schema.Types.ObjectId, ref: 'Community', required: true },
  source: { type: String, enum: ['csv', 'simulated', 'iot'], required: true },
  filename: { type: String, maxlength: 200 },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: ['processing', 'completed', 'failed'], default: 'processing' },
  counts: { received: { type: Number, default: 0 }, inserted: { type: Number, default: 0 }, duplicates: { type: Number, default: 0 }, invalid: { type: Number, default: 0 } },
  rowErrors: { type: [{ _id: false, row: Number, message: String }], default: [] },
  params: Schema.Types.Mixed,
}, { timestamps: true });
batchSchema.index({ community: 1, createdAt: -1 });

export const Reading = mongoose.model('Reading', readingSchema);
export const ImportBatch = mongoose.model('ImportBatch', batchSchema);
