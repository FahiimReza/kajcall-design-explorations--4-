/**
 * Static KajCall catalogs shared by the UI: pipeline stage layout, Dhaka areas,
 * trades, accent colours and Bangla labels. Contains no call/worker data — all
 * calls and workers come live from Spring Boot (:8080).
 */
import { KajCallTrade } from '../types/kajcall';

export const STAGE_ENDS = [3, 9, 12, 16, 19, 24] as const;
export const STAGE_NAMES = [
  'Call',
  'Speech to text',
  'ML trade',
  'Match',
  'SMS',
  'Connect',
] as const;

export const DHAKA_AREAS = [
  'Banani',
  'Dhanmondi',
  'Gulshan',
  'Mirpur',
  'Uttara',
  'Mohammadpur',
  'Bashundhara',
  'Motijheel',
  'Badda',
] as const;

export const KAJCALL_TRADES: KajCallTrade[] = [
  'Electrician',
  'Plumber',
  'Painter',
  'Mason',
  'Carpenter',
  'General Labor',
];

export const TRADE_ACCENTS: Record<KajCallTrade, string> = {
  Electrician: '#D97706',
  Plumber: '#0284C7',
  Painter: '#7C3AED',
  Mason: '#059669',
  Carpenter: '#CA8A04',
  'General Labor': '#EA580C',
};

export const TRADE_BN: Record<KajCallTrade, string> = {
  Electrician: 'ইলেকট্রিশিয়ান',
  Plumber: 'প্লাম্বার',
  Painter: 'পেইন্টার',
  Mason: 'রাজমিস্ত্রি',
  Carpenter: 'কাঠমিস্ত্রি',
  'General Labor': 'সাধারণ কর্মী',
};

export const AREA_BN: Record<string, string> = {
  Banani: 'বনানী',
  Dhanmondi: 'ধানমন্ডি',
  Gulshan: 'গুলশান',
  Mirpur: 'মিরপুর',
  Uttara: 'উত্তরা',
  Mohammadpur: 'মোহাম্মদপুর',
  Bashundhara: 'বসুন্ধরা',
  Motijheel: 'মতিঝিল',
  Badda: 'বাড্ডা',
};

/** Sample caller requests for the Mobile dialer presets (sent to the real pipeline). */
export interface CallerScript {
  id: string;
  label: string;
  area: string;
  trade: KajCallTrade;
  callerLine: string;
}

export const CALLER_SCRIPTS: CallerScript[] = [
  {
    id: 'plumber',
    label: 'Plumber · Dhanmondi',
    area: 'Dhanmondi',
    trade: 'Plumber',
    callerLine: 'ভাই আমাদের বাসার পাইপটা লিক করছে, একজন প্লাম্বার লাগবে',
  },
  {
    id: 'electrician',
    label: 'Electrician · Banani',
    area: 'Banani',
    trade: 'Electrician',
    callerLine: 'ভাই রুমের সুইচবোর্ডে স্পার্ক করছে, জরুরি ইলেকট্রিশিয়ান লাগবে',
  },
  {
    id: 'labor',
    label: 'General Labor · Gulshan',
    area: 'Gulshan',
    trade: 'General Labor',
    callerLine: 'গুলশানে ফার্নিচার সরানোর জন্য আগামীকাল সকালে ২ জন কর্মী লাগবে',
  },
];
