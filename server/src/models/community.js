import mongoose from 'mongoose';
const { Schema } = mongoose;

const slab = new Schema({ _id: false, upTo: { type: Number, min: 0, default: null }, rate: { type: Number, min: 0, required: true } });
const tariff = new Schema({ _id: false, slabs: { type: [slab], default: [] }, fixedCharge: { type: Number, min: 0, default: 0 } });

const communitySchema = new Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  joinCode: { type: String, required: true, unique: true },
  timezone: { type: String, default: 'Asia/Kolkata' },
  settings: {
    currency: { type: String, default: 'INR', maxlength: 3 },
    carbonKgPerKwh: { type: Number, default: 0.82, min: 0 },
    // Tariffs are applied per meter per calendar month (slab upTo = cumulative monthly units).
    tariffs: {
      electricity: { type: tariff, default: () => ({ slabs: [{ upTo: 100, rate: 3 }, { upTo: 300, rate: 5.5 }, { upTo: null, rate: 8 }], fixedCharge: 50 }) },
      water: { type: tariff, default: () => ({ slabs: [{ upTo: 10000, rate: 0.01 }, { upTo: null, rate: 0.02 }], fixedCharge: 20 }) },
    },
    nightStartHour: { type: Number, default: 0, min: 0, max: 23 },
    nightEndHour: { type: Number, default: 5, min: 1, max: 24 },
    nightRatio: { type: Number, default: 0.6, min: 0.1, max: 5 },
    leakMinPerHour: { type: Number, default: 3, min: 0 },
    spikeSigma: { type: Number, default: 4, min: 2, max: 20 },
  },
}, { timestamps: true });

export const Community = mongoose.model('Community', communitySchema);
