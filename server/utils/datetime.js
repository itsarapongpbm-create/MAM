/**
 * Thailand (Asia/Bangkok, UTC+7) Date & Time Utilities
 * ป้องกันบั๊กวันที่ถอยหลังเป็นเมื่อวานในช่วง 00:00–06:59 น. เมื่อรันบน Cloud VPS ที่ตั้งเวลาเป็น UTC
 */

const BANGKOK_TZ = 'Asia/Bangkok';

const datePartsFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: BANGKOK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
});

function getBangkokParts(dateInput = new Date()) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    const safe = Number.isNaN(d.getTime()) ? new Date() : d;
    const map = {};
    for (const part of datePartsFormatter.formatToParts(safe)) {
        if (part.type !== 'literal') {
            map[part.type] = part.value;
        }
    }
    // ป้องกันกรณี Intl คืน hour='24' ตอนเที่ยงคืน
    if (map.hour === '24') map.hour = '00';
    return {
        year: map.year,
        month: map.month,
        day: map.day,
        hour: map.hour,
        minute: map.minute,
        second: map.second
    };
}

/**
 * คืนวันที่ตามเวลาประเทศไทยในรูปแบบ YYYY-MM-DD
 */
function getBangkokDateString(dateInput = new Date()) {
    const p = getBangkokParts(dateInput);
    return `${p.year}-${p.month}-${p.day}`;
}

/**
 * คืนเวลาตามเวลาประเทศไทยในรูปแบบ HH:mm
 */
function getBangkokTimeString(dateInput = new Date()) {
    const p = getBangkokParts(dateInput);
    return `${p.hour}:${p.minute}`;
}

/**
 * คืนปี-เดือนตามเวลาประเทศไทยในรูปแบบ YYYY-MM
 */
function getBangkokYearMonth(dateInput = new Date()) {
    const p = getBangkokParts(dateInput);
    return `${p.year}-${p.month}`;
}

/**
 * คืนงวดเอกสารตามเวลาประเทศไทยในรูปแบบ YYYYMM
 */
function getBangkokPeriodYm(dateInput = new Date()) {
    // หากส่งมาเป็น YYYY-MM-DD อยู่แล้ว ให้ตัดโดยตรงไม่ต้องแปลงผ่าน UTC Date
    if (typeof dateInput === 'string') {
        const m = dateInput.trim().match(/^(\d{4})-(\d{2})/);
        if (m) return `${m[1]}${m[2]}`;
    }
    const p = getBangkokParts(dateInput);
    return `${p.year}${p.month}`;
}

/**
 * คืนปี ค.ศ. ปัจจุบันตามเวลาประเทศไทย (number)
 */
function getBangkokYear(dateInput = new Date()) {
    return Number(getBangkokParts(dateInput).year);
}

/**
 * คืนเดือน (1-12) ตามเวลาประเทศไทย (number)
 */
function getBangkokMonth(dateInput = new Date()) {
    return Number(getBangkokParts(dateInput).month);
}

/**
 * คืนวันที่ตามเวลาประเทศไทยบวก/ลบจำนวนวัน (YYYY-MM-DD)
 */
function getBangkokDateOffset(daysOffset = 0, baseDate = new Date()) {
    const d = baseDate instanceof Date ? new Date(baseDate.getTime()) : new Date(baseDate);
    d.setTime(d.getTime() + Number(daysOffset) * 86400000);
    return getBangkokDateString(d);
}

module.exports = {
    BANGKOK_TZ,
    getBangkokParts,
    getBangkokDateString,
    getBangkokTimeString,
    getBangkokYearMonth,
    getBangkokPeriodYm,
    getBangkokYear,
    getBangkokMonth,
    getBangkokDateOffset
};
