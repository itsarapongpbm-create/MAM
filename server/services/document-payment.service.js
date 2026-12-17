/**
 * Document & Expense Payment, Bank Ledger Sync, and Document Chain Service
 * รองรับการรับ/จ่ายเงินหลายช่องทาง (FlowAccount Advance Parity), ซิงค์บัญชีธนาคารอัตโนมัติ
 * และสร้างสายโซ่เอกสารเชื่อมโยงแบบ Recursive (QT -> BN -> INV -> RE / CN / DN)
 */

const { db } = require('../database');
const { getBangkokDateString } = require('../utils/datetime');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const METHOD_LABELS = {
    CASH: 'เงินสด',
    TRANSFER: 'โอนเงิน',
    CHEQUE: 'เช็ค',
    CREDIT_CARD: 'บัตรเครดิต',
    PETTY_CASH: 'เงินสดย่อย',
    OTHER: 'ช่องทางอื่นๆ',
    SPLIT: 'หลายช่องทาง'
};

function normalizeMethodCode(raw) {
    const s = String(raw || 'TRANSFER').trim();
    const u = s.toUpperCase();
    if (['CASH', 'TRANSFER', 'CHEQUE', 'CREDIT_CARD', 'PETTY_CASH', 'OTHER', 'SPLIT'].includes(u)) return u;
    if (s.includes('เงินสดย่อย')) return 'PETTY_CASH';
    if (s.includes('เงินสด')) return 'CASH';
    if (s.includes('เช็ค')) return 'CHEQUE';
    if (s.includes('บัตรเครดิต')) return 'CREDIT_CARD';
    if (s.includes('โอน')) return 'TRANSFER';
    return 'OTHER';
}

function normalizePaymentChannels(body = {}) {
    let channels = Array.isArray(body.channels) ? body.channels.filter(c => c && (parseFloat(c.amount) || 0) > 0) : [];
    if (channels.length === 0) {
        const amt = round2(body.amount !== undefined ? body.amount : body.paid_amount);
        const methodCode = normalizeMethodCode(body.method || body.payment_method || 'TRANSFER');
        channels = [{
            method: methodCode,
            method_label: METHOD_LABELS[methodCode] || body.payment_method || methodCode,
            amount: amt,
            bank_account_id: body.bank_account_id ? Number(body.bank_account_id) : null,
            bank_name: body.bank_name || '',
            ref_no: body.ref_no || body.payment_ref || '',
            fee_amount: round2(body.fee_amount || 0)
        }];
    } else {
        channels = channels.map(ch => {
            const methodCode = normalizeMethodCode(ch.method || 'TRANSFER');
            return {
                method: methodCode,
                method_label: ch.method_label || METHOD_LABELS[methodCode] || methodCode,
                amount: round2(ch.amount),
                bank_account_id: ch.bank_account_id ? Number(ch.bank_account_id) : null,
                bank_name: ch.bank_name || '',
                ref_no: ch.ref_no || '',
                fee_amount: round2(ch.fee_amount || 0),
                cheque_bank: ch.cheque_bank || '',
                cheque_date: ch.cheque_date || '',
                cheque_no: ch.cheque_no || '',
                cheque_deposit_date: ch.cheque_deposit_date || '',
                cheque_account_id: ch.cheque_account_id ? Number(ch.cheque_account_id) : null,
                cheque_clear_date: ch.cheque_clear_date || '',
                other_type: ch.other_type || '',
                other_channel: ch.other_channel || ''
            };
        });
    }

    const totalChannelAmount = round2(channels.reduce((s, c) => s + c.amount, 0));
    const totalFee = round2(channels.reduce((s, c) => s + (c.fee_amount || 0), 0));
    const primaryMethod = channels.length > 1 ? 'SPLIT' : channels[0].method;
    const displayLabel = channels.length > 1
        ? channels.map(c => `${c.method_label} ฿${c.amount.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`).join(' + ')
        : (channels[0].method_label || METHOD_LABELS[primaryMethod] || primaryMethod);

    const primaryAccountId = channels.find(c => c.bank_account_id)?.bank_account_id || null;
    const primaryBankName = channels.map(c => c.bank_name).filter(Boolean).join(', ');
    const primaryRefNo = channels.map(c => c.ref_no || c.cheque_no).filter(Boolean).join(', ') || body.ref_no || body.payment_ref || '';

    return {
        channels,
        totalChannelAmount,
        totalFee,
        primaryMethod,
        displayLabel,
        primaryAccountId,
        primaryBankName,
        primaryRefNo
    };
}

async function postBankTransaction({
    companyId = 1,
    accountId,
    date,
    type = 'INCOME', // 'INCOME' | 'EXPENSE'
    amount,
    fee = 0,
    channel = 'TRANSFER',
    refDocType,
    refDocId,
    refNumber,
    partyName,
    description,
    slipUrl = '',
    createdBy = 'System'
}) {
    if (!accountId || !(Number(amount) > 0)) return null;
    const acc = await db.getAsync(`SELECT * FROM bank_accounts WHERE id = ?${db.lockClause()}`, [accountId]);
    if (!acc) return null;

    const amt = round2(amount);
    const feeVal = round2(fee);
    const curBal = round2(acc.current_balance || 0);
    const delta = type === 'INCOME' ? (amt - feeVal) : -(amt + feeVal);
    const newBal = round2(curBal + delta);

    const txRes = await db.runAsync(`
        INSERT INTO bank_transactions (
            company_id, account_id, transaction_date, type, amount, fee, balance_after,
            channel, ref_doc_type, ref_doc_id, ref_number, payer_payee_name, description, slip_url, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        companyId, acc.id, date || getBangkokDateString(), type, amt, feeVal, newBal,
        channel || 'TRANSFER', refDocType || null, refDocId || null, refNumber || null,
        partyName || '', description || '', slipUrl || null, createdBy
    ]);

    await db.runAsync(
        'UPDATE bank_accounts SET current_balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [newBal, acc.id]
    );

    return { id: txRes.lastID, account_id: acc.id, account_name: acc.account_name, balance_after: newBal };
}

async function reverseBankTransaction(bankTxId) {
    if (!bankTxId) return;
    const tx = await db.getAsync(`SELECT * FROM bank_transactions WHERE id = ?${db.lockClause()}`, [bankTxId]);
    if (!tx) return;
    const acc = await db.getAsync(`SELECT * FROM bank_accounts WHERE id = ?${db.lockClause()}`, [tx.account_id]);
    if (acc) {
        const amt = round2(tx.amount);
        const feeVal = round2(tx.fee);
        const curBal = round2(acc.current_balance || 0);
        const revertDelta = tx.type === 'INCOME' ? -(amt - feeVal) : (amt + feeVal);
        await db.runAsync(
            'UPDATE bank_accounts SET current_balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [round2(curBal + revertDelta), acc.id]
        );
    }
    await db.runAsync('DELETE FROM bank_transactions WHERE id = ?', [tx.id]);
}

async function postChannelsToBank({ channels, date, direction, refDocType, refDocId, refNumber, partyName, description, slipUrl, createdBy = 'System' }) {
    const txIds = [];
    for (const ch of channels) {
        const targetAccId = ch.bank_account_id || ch.cheque_account_id || null;
        if (!targetAccId) continue;
        const posted = await postBankTransaction({
            accountId: targetAccId,
            date,
            type: direction,
            amount: ch.amount,
            fee: ch.fee_amount || 0,
            channel: ch.method,
            refDocType,
            refDocId,
            refNumber: ch.ref_no || ch.cheque_no || refNumber,
            partyName,
            description: `${description} (${ch.method_label || ch.method})`,
            slipUrl,
            createdBy
        });
        if (posted) {
            ch.bank_tx_id = posted.id;
            if (!ch.bank_name) ch.bank_name = posted.account_name;
            txIds.push(posted.id);
        }
    }
    return txIds;
}

async function recalculateDocumentPaymentState(docId) {
    const doc = await db.getAsync('SELECT * FROM documents WHERE id = ?', [docId]);
    if (!doc) return null;

    const payments = await db.allAsync('SELECT * FROM document_payments WHERE document_id = ?', [docId]);
    // Credit towards invoice = cash received + WHT withheld by customer + adjustment reduction
    const totalSettled = round2(payments.reduce((s, p) => {
        return s + (Number(p.amount) || 0) + (Number(p.wht_amount) || 0) - (Number(p.adjustment_amount) || 0);
    }, 0));
    const grandTotal = round2(doc.grand_total || 0);
    const balanceDue = round2(Math.max(0, grandTotal - totalSettled));

    let newStatus = doc.status;
    if (doc.status !== 'CANCELLED') {
        if (payments.length === 0) {
            newStatus = 'ISSUED';
        } else if (balanceDue <= 0.01) {
            newStatus = doc.doc_type === 'CREDIT_NOTE' ? 'REFUNDED' : 'PAID';
        } else {
            newStatus = 'PARTIAL_PAID';
        }
    }

    await db.runAsync(`
        UPDATE documents
        SET paid_amount = ?, balance_due = ?, status = ?,
            paid_at = CASE WHEN ? IN ('PAID', 'REFUNDED') THEN COALESCE(paid_at, CURRENT_TIMESTAMP) ELSE NULL END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `, [totalSettled, balanceDue, newStatus, newStatus, docId]);

    return await db.getAsync('SELECT * FROM documents WHERE id = ?', [docId]);
}

async function recalculateExpensePaymentState(expenseId) {
    const exp = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [expenseId]);
    if (!exp) return null;

    const payments = await db.allAsync(
        'SELECT * FROM expense_payments WHERE expense_id = ? ORDER BY paid_date DESC, id DESC',
        [expenseId]
    );
    // Note: expenses.net_total already has exp.wht_amount deducted when WHT was set on the expense form.
    // Only count payment-level wht_amount toward net_total if the expense itself had no pre-deducted WHT.
    const expAlreadyDeductedWht = Number(exp.wht_amount || 0) > 0;
    const totalSettled = round2(payments.reduce((s, p) => {
        return s + (Number(p.amount) || 0) + (expAlreadyDeductedWht ? 0 : (Number(p.wht_amount) || 0));
    }, 0));
    const netTotal = round2(exp.net_total || 0);
    const balanceDue = round2(Math.max(0, netTotal - totalSettled));

    let newStatus = exp.payment_status;
    if (newStatus !== 'CANCELLED') {
        if (payments.length === 0) {
            newStatus = 'UNPAID';
        } else if (balanceDue <= 0.01) {
            newStatus = 'PAID';
        } else {
            newStatus = 'PARTIAL_PAID';
        }
    }

    const latest = payments[0] || null;
    await db.runAsync(`
        UPDATE expenses
        SET paid_amount = ?, balance_due = ?, payment_status = ?,
            paid_date = ?, payment_method = COALESCE(?, payment_method),
            payment_ref = COALESCE(?, payment_ref),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `, [
        totalSettled, balanceDue, newStatus,
        latest ? latest.paid_date : null,
        latest ? (METHOD_LABELS[latest.method] || latest.method) : null,
        latest ? latest.ref_no : null,
        expenseId
    ]);

    return await db.getAsync('SELECT * FROM expenses WHERE id = ?', [expenseId]);
}

async function recordExpenseStatusLog(expenseId, action, fromStatus, toStatus, userId = null, reason = null) {
    try {
        await db.runAsync(`
            INSERT INTO expense_status_logs (expense_id, action, from_status, to_status, user_id, reason)
            VALUES (?, ?, ?, ?, ?, ?)
        `, [expenseId, action, fromStatus || null, toStatus || null, userId || null, reason || null]);
    } catch (err) {
        console.warn('[ExpenseStatusLog] Warning:', err.message);
    }
}

/**
 * Recursive graph traversal of all documents connected to docId (ancestors + descendants + links).
 */
async function getDocumentChain(docId) {
    const startDoc = await db.getAsync('SELECT * FROM documents WHERE id = ?', [docId]);
    if (!startDoc) return null;

    const visitedIds = new Set([startDoc.id]);
    const queue = [startDoc.id];
    const edges = [];
    const nodesMap = new Map([[startDoc.id, startDoc]]);

    while (queue.length > 0 && visitedIds.size < 40) {
        const curId = queue.shift();
        const curDoc = nodesMap.get(curId);

        const directLinks = await db.allAsync(`
            SELECT * FROM document_links WHERE source_doc_id = ? OR target_doc_id = ?
        `, [curId, curId]);

        for (const lk of directLinks) {
            edges.push(lk);
            const neighborId = lk.source_doc_id === curId ? lk.target_doc_id : lk.source_doc_id;
            if (neighborId && !visitedIds.has(neighborId)) {
                const nDoc = await db.getAsync('SELECT * FROM documents WHERE id = ?', [neighborId]);
                if (nDoc) {
                    visitedIds.add(nDoc.id);
                    nodesMap.set(nDoc.id, nDoc);
                    queue.push(nDoc.id);
                }
            }
        }

        // Also resolve ref_doc_number fallback in both directions
        if (curDoc && curDoc.ref_doc_number) {
            const refDoc = await db.getAsync('SELECT * FROM documents WHERE doc_number = ?', [curDoc.ref_doc_number]);
            if (refDoc && !visitedIds.has(refDoc.id)) {
                visitedIds.add(refDoc.id);
                nodesMap.set(refDoc.id, refDoc);
                edges.push({ source_doc_id: refDoc.id, target_doc_id: curDoc.id, link_type: 'CONVERT', amount: curDoc.grand_total });
                queue.push(refDoc.id);
            }
        }
        if (curDoc && curDoc.doc_number) {
            const children = await db.allAsync('SELECT * FROM documents WHERE ref_doc_number = ?', [curDoc.doc_number]);
            for (const ch of children) {
                if (!visitedIds.has(ch.id)) {
                    visitedIds.add(ch.id);
                    nodesMap.set(ch.id, ch);
                    edges.push({ source_doc_id: curDoc.id, target_doc_id: ch.id, link_type: 'CONVERT', amount: ch.grand_total });
                    queue.push(ch.id);
                }
            }
        }
    }

    const nodes = Array.from(nodesMap.values())
        .sort((a, b) => new Date(a.created_at || a.issue_date || 0) - new Date(b.created_at || b.issue_date || 0))
        .map(d => ({
            id: d.id,
            doc_type: d.doc_type,
            doc_number: d.doc_number || '(ฉบับร่าง)',
            issue_date: d.issue_date,
            grand_total: d.grand_total,
            paid_amount: d.paid_amount,
            balance_due: d.balance_due,
            status: d.status,
            ref_doc_number: d.ref_doc_number,
            is_current: d.id === startDoc.id,
            created_at: d.created_at
        }));

    // Deduplicate edges
    const edgeSet = new Set();
    const uniqueEdges = [];
    for (const e of edges) {
        const k = `${e.source_doc_id}->${e.target_doc_id}:${e.link_type}`;
        if (!edgeSet.has(k)) {
            edgeSet.add(k);
            uniqueEdges.push(e);
        }
    }

    const payments = await db.allAsync('SELECT * FROM document_payments WHERE document_id = ? ORDER BY paid_date DESC, id DESC', [docId]);
    const statusLogs = await db.allAsync('SELECT * FROM document_status_logs WHERE document_id = ? ORDER BY id DESC', [docId]);

    return {
        current_id: startDoc.id,
        nodes,
        edges: uniqueEdges,
        payments: payments.map(p => ({
            ...p,
            channels: p.channels_json ? safeJsonParse(p.channels_json, []) : []
        })),
        status_logs: statusLogs
    };
}

function safeJsonParse(str, fallback) {
    try { return JSON.parse(str); } catch (_) { return fallback; }
}

module.exports = {
    round2,
    METHOD_LABELS,
    normalizeMethodCode,
    normalizePaymentChannels,
    postBankTransaction,
    reverseBankTransaction,
    postChannelsToBank,
    recalculateDocumentPaymentState,
    recalculateExpensePaymentState,
    recordExpenseStatusLog,
    getDocumentChain,
    safeJsonParse
};
