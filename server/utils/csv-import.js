/**
 * Zero-Dependency RFC-4180 CSV Parser, Thai/FlowAccount Header Mapper,
 * and Row Normalizer for Bulk Import (Customers, Vendors, Products).
 */

const MAX_IMPORT_ROWS = 2000;

/**
 * Parse RFC-4180 CSV text (supports UTF-8 BOM, CRLF/LF, quoted commas & newlines).
 * @param {string} rawText
 * @returns {{ headers: string[], rows: Array<{ rowNum: number, values: string[] }> }}
 */
function parseCsv(rawText) {
    if (typeof rawText !== 'string') return { headers: [], rows: [] };
    let text = rawText.replace(/^\uFEFF/, '');
    if (!text.trim()) return { headers: [], rows: [] };

    const matrix = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                field += ch;
            }
        } else {
            if (ch === '"') {
                inQuotes = true;
            } else if (ch === ',') {
                row.push(field.trim());
                field = '';
            } else if (ch === '\r') {
                if (text[i + 1] === '\n') i++;
                row.push(field.trim());
                matrix.push(row);
                row = [];
                field = '';
            } else if (ch === '\n') {
                row.push(field.trim());
                matrix.push(row);
                row = [];
                field = '';
            } else {
                field += ch;
            }
        }
    }
    if (field.length > 0 || row.length > 0) {
        row.push(field.trim());
        matrix.push(row);
    }

    // Filter completely blank rows while preserving original 1-based line numbers
    const nonEmpty = [];
    for (let i = 0; i < matrix.length; i++) {
        const r = matrix[i];
        if (r.some(cell => cell !== '')) {
            nonEmpty.push({ rowNum: i + 1, values: r });
        }
    }
    if (nonEmpty.length === 0) return { headers: [], rows: [] };

    const headers = nonEmpty[0].values.map(h => h.replace(/^\uFEFF/, '').trim());
    const rows = nonEmpty.slice(1);
    return { headers, rows };
}

function normKey(str) {
    return String(str || '')
        .toLowerCase()
        .replace(/[\s_\-()\/\.]+/g, '')
        .trim();
}

const CONTACT_HEADER_MAP = {
    code: ['code', 'รหัส', 'รหัสลูกค้า', 'รหัสผู้ขาย', 'รหัสคู่ค้า', 'customercode', 'vendorcode', 'contactcode'],
    name: ['name', 'company', 'companyname', 'ชื่อ', 'ชื่อธุรกิจบริษัท', 'ชื่อบริษัท', 'ชื่อลูกค้า', 'ชื่อผู้ขาย', 'ชื่อคู่ค้า', 'ชื่อผู้จำหน่าย'],
    entity_type: ['entitytype', 'ประเภท', 'ประเภทนิติบุคคล', 'ประเภทผู้ติดต่อ', 'นิติบุคคลบุคคลธรรมดา'],
    tax_id: ['taxid', 'เลขประจำตัวผู้เสียภาษี', 'เลขผู้เสียภาษี', 'เลขประจำตัวผู้เสียภาษีอากร', 'เลขภาษี'],
    branch: ['branch', 'สาขา', 'สำนักงานสาขา', 'รหัสสาขา'],
    address: ['address', 'ที่อยู่', 'ที่อยู่จดทะเบียน'],
    postal_code: ['postalcode', 'zipcode', 'รหัสไปรษณีย์'],
    shipping_address: ['shippingaddress', 'ที่อยู่จัดส่ง', 'ข้อมูลจัดส่ง'],
    office_phone: ['officephone', 'เบอร์สำนักงาน', 'โทรสำนักงาน'],
    fax: ['fax', 'เบอร์โทรสาร', 'แฟกซ์'],
    website: ['website', 'เว็บไซต์'],
    contact_person: ['contactperson', 'ชื่อผู้ติดต่อ', 'ผู้ติดต่อ'],
    email: ['email', 'อีเมล', 'emailaddress'],
    phone: ['phone', 'mobile', 'mobilephone', 'เบอร์โทร', 'เบอร์มือถือ', 'โทรศัพท์'],
    credit_days: ['creditdays', 'credit', 'เครดิตวัน', 'เครดิต', 'วันเครดิต', 'เงื่อนไขการชำระเงิน']
};

const PRODUCT_HEADER_MAP = {
    code: ['code', 'sku', 'productcode', 'รหัส', 'รหัสสินค้า', 'รหัสsku'],
    name: ['name', 'productname', 'itemname', 'ชื่อสินค้า', 'ชื่อสินค้าบริการ', 'รายการ', 'ชื่อ'],
    type: ['type', 'producttype', 'ประเภท', 'ชนิด'],
    category: ['category', 'หมวดหมู่', 'หมวดหมู่สินค้า', 'กลุ่มสินค้า'],
    description: ['description', 'รายละเอียด', 'หมายเหตุ', 'คำอธิบาย'],
    unit: ['unit', 'หน่วย', 'หน่วยนับ'],
    cost_price: ['costprice', 'cost', 'ต้นทุน', 'ราคาทุน', 'ต้นทุนต่อหน่วย'],
    unit_price: ['unitprice', 'price', 'sellingprice', 'ราคาขาย', 'ราคาต่อหน่วย', 'ราคา'],
    quantity_on_hand: ['quantityonhand', 'quantity', 'qty', 'stock', 'stockquantity', 'จำนวนคงเหลือ', 'สต็อกตั้งต้น', 'คงเหลือ', 'จำนวน'],
    min_stock_level: ['minstocklevel', 'minstock', 'reorderpoint', 'จุดสั่งซื้อ', 'สต็อกขั้นต่ำ', 'ขั้นต่ำ'],
    vat_rate: ['vatrate', 'vat', 'ภาษี', 'อัตราภาษี']
};

function buildColumnIndex(headers, aliasMap) {
    const colIndex = {};
    const detected = [];
    const lookup = new Map();
    for (const [field, aliases] of Object.entries(aliasMap)) {
        aliases.forEach(a => lookup.set(normKey(a), field));
    }

    headers.forEach((rawHeader, idx) => {
        const mapped = lookup.get(normKey(rawHeader));
        if (mapped && colIndex[mapped] === undefined) {
            colIndex[mapped] = idx;
            detected.push({ header: rawHeader, field: mapped });
        }
    });
    return { colIndex, detected };
}

function parseNum(val, defaultVal = 0) {
    if (val === undefined || val === null || val === '') return { ok: true, value: defaultVal, provided: false };
    const cleaned = String(val).replace(/[฿,\s]/g, '');
    if (cleaned === '') return { ok: true, value: defaultVal, provided: false };
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return { ok: false, value: defaultVal, provided: true };
    return { ok: true, value: n, provided: true };
}

function normalizeContactRow(values, colIndex, contactType) {
    const get = (field) => (colIndex[field] !== undefined ? (values[colIndex[field]] || '').trim() : '');
    const errors = [];

    const code = get('code');
    const name = get('name');
    if (!name) errors.push('ต้องระบุชื่อธุรกิจ/ลูกค้า');

    const rawEntity = get('entity_type');
    let entity_type = 'JURISTIC';
    if (rawEntity) {
        const lower = rawEntity.toLowerCase();
        if (lower.includes('บุคคล') || lower === 'individual' || lower === 'person') {
            entity_type = 'INDIVIDUAL';
        } else {
            entity_type = 'JURISTIC';
        }
    } else if (name) {
        const looksJuristic = name.includes('บริษัท') || name.includes('บจก') || name.includes('หจก') || name.includes('ห้างหุ้นส่วน') || name.includes('จำกัด');
        entity_type = looksJuristic ? 'JURISTIC' : 'INDIVIDUAL';
    }

    const rawTax = get('tax_id').replace(/[\s\-]/g, '');
    if (rawTax && !/^\d{10,13}$/.test(rawTax)) {
        errors.push('เลขประจำตัวผู้เสียภาษีควรเป็นตัวเลข 10–13 หลัก');
    }

    const rawCredit = get('credit_days');
    let credit_days = 30;
    if (rawCredit) {
        if (rawCredit.includes('เงินสด')) {
            credit_days = 0;
        } else {
            const digits = rawCredit.replace(/[^\d]/g, '');
            const parsed = parseNum(digits, 30);
            if (!parsed.ok || parsed.value < 0 || parsed.value > 365) {
                errors.push('จำนวนวันเครดิตไม่ถูกต้อง (0–365)');
            } else {
                credit_days = Math.round(parsed.value);
            }
        }
    }
    const credit_terms = credit_days > 0 ? `เครดิต ${credit_days} วัน` : 'เงินสด';

    const email = get('email');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.push('รูปแบบอีเมลไม่ถูกต้อง');
    }

    const phone = get('phone');
    return {
        errors,
        normalized: {
            code: code || null,
            name,
            contact_type: contactType,
            entity_type,
            credit_days,
            credit_terms,
            tax_id: rawTax || null,
            branch: get('branch') || 'สำนักงานใหญ่',
            address: get('address') || null,
            postal_code: get('postal_code') || null,
            shipping_address: get('shipping_address') || null,
            office_phone: get('office_phone') || null,
            fax: get('fax') || null,
            website: get('website') || null,
            contact_person: get('contact_person') || null,
            email: email || null,
            phone: phone || null,
            mobile_phone: phone || null
        }
    };
}

function normalizeProductRow(values, colIndex) {
    const get = (field) => (colIndex[field] !== undefined ? (values[colIndex[field]] || '').trim() : '');
    const errors = [];

    const code = get('code');
    const name = get('name');
    if (!name) errors.push('ต้องระบุชื่อสินค้า/บริการ');

    const rawType = get('type').toLowerCase();
    const type = (rawType === 'service' || rawType.includes('บริการ')) ? 'SERVICE' : 'PRODUCT';

    const costParsed = parseNum(get('cost_price'), 0);
    if (!costParsed.ok || costParsed.value < 0) errors.push('ราคาทุนต้องเป็นตัวเลข >= 0');

    const priceParsed = parseNum(get('unit_price'), 0);
    if (!priceParsed.ok || priceParsed.value < 0) errors.push('ราคาขายต้องเป็นตัวเลข >= 0');

    const qtyParsed = parseNum(get('quantity_on_hand'), 0);
    if (!qtyParsed.ok || qtyParsed.value < 0) errors.push('จำนวนคงเหลือต้องเป็นตัวเลข >= 0');

    const minParsed = parseNum(get('min_stock_level'), 5);
    if (!minParsed.ok || minParsed.value < 0) errors.push('สต็อกขั้นต่ำต้องเป็นตัวเลข >= 0');

    const vatParsed = parseNum(get('vat_rate'), 7);
    if (!vatParsed.ok || vatParsed.value < 0 || vatParsed.value > 100) errors.push('อัตรา VAT ไม่ถูกต้อง');

    const qty = type === 'SERVICE' ? 0 : qtyParsed.value;

    return {
        errors,
        stockProvided: qtyParsed.provided && type !== 'SERVICE',
        normalized: {
            code: code || null,
            name,
            type,
            category: get('category') || 'ทั่วไป',
            description: get('description') || null,
            unit: get('unit') || (type === 'SERVICE' ? 'งาน' : 'ชิ้น'),
            cost_price: costParsed.value,
            unit_price: priceParsed.value,
            quantity_on_hand: qty,
            min_stock_level: minParsed.value,
            vat_rate: vatParsed.value
        }
    };
}

function getCsvTemplate(entity) {
    const BOM = '\uFEFF';
    if (entity === 'customers') {
        return BOM + [
            'รหัสลูกค้า,ชื่อธุรกิจ/บริษัท,ประเภท,เลขประจำตัวผู้เสียภาษี,สาขา,ที่อยู่,รหัสไปรษณีย์,ชื่อผู้ติดต่อ,อีเมล,เบอร์มือถือ,เครดิต (วัน)',
            'CUS-1001,บริษัท ตัวอย่างลูกค้า จำกัด,นิติบุคคล,0105560012345,สำนักงานใหญ่,"123 ถ.สุขุมวิท แขวงคลองเตย เขตคลองเตย กรุงเทพฯ",10110,คุณสมชาย ใจดี,somchai@example.com,081-234-5678,30',
            'CUS-1002,คุณสมหญิง รักดี,บุคคลธรรมดา,,สำนักงานใหญ่,"45/2 ถ.ลาดพร้าว กรุงเทพฯ",10310,คุณสมหญิง,somying@example.com,089-876-5432,0'
        ].join('\r\n') + '\r\n';
    }
    if (entity === 'vendors') {
        return BOM + [
            'รหัสผู้ขาย,ชื่อผู้ขาย/บริษัท,ประเภท,เลขประจำตัวผู้เสียภาษี,สาขา,ที่อยู่,รหัสไปรษณีย์,ชื่อผู้ติดต่อ,อีเมล,เบอร์มือถือ,เครดิต (วัน)',
            'VEN-1001,บริษัท ซัพพลายเออร์ไทย จำกัด,นิติบุคคล,0105560098765,สำนักงานใหญ่,"88 ถ.พระราม 2 เขตบางขุนเทียน กรุงเทพฯ",10150,คุณวิชัย จัดส่ง,sales@supplier.co.th,02-415-0000,30',
            'VEN-1002,ร้านกล่องบรรจุภัณฑ์ดีไซน์,บุคคลธรรมดา,,สำนักงานใหญ่,"99 ถ.เพชรเกษม กรุงเทพฯ",10160,คุณมานะ,box@example.com,086-111-2222,15'
        ].join('\r\n') + '\r\n';
    }
    return BOM + [
        'รหัสสินค้า,ชื่อสินค้า/บริการ,ประเภท,หมวดหมู่,หน่วย,ราคาทุน,ราคาขาย,จำนวนคงเหลือ,สต็อกขั้นต่ำ,VAT,รายละเอียด',
        'SKU-1001,กระเช้าของขวัญพรีเมียม Size M,PRODUCT,แบบกระเป๋าและกระเช้า,ชุด,450,890,25,5,7,กระเช้าหวายสานพร้อมริบบิ้น',
        'SKU-1002,คุกกี้เนยสดกล่องเหล็ก 200g,PRODUCT,ขนมและของทานเล่น,กล่อง,95,180,100,15,7,สูตรเนยแท้ไม่ใส่สารกันเสีย',
        'SRV-1001,ค่าบริการจัดส่งด่วนในกรุงเทพฯ,SERVICE,บริการ,งาน,0,250,0,0,7,จัดส่งภายในวันเดียวกัน'
    ].join('\r\n') + '\r\n';
}

module.exports = {
    MAX_IMPORT_ROWS,
    parseCsv,
    CONTACT_HEADER_MAP,
    PRODUCT_HEADER_MAP,
    buildColumnIndex,
    normalizeContactRow,
    normalizeProductRow,
    getCsvTemplate
};
