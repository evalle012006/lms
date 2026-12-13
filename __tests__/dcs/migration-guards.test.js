import fs from 'fs';
import path from 'path';

const dir = path.join(process.cwd(), 'database/dcs-cashbook-transactions-migration');
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');

describe('DCS migration guards', () => {
    test('v2 sheet (029) keeps MCBU return net of CSF return', () => {
        const sql = read('029_fn_get_daily_collection_sheet_v2_group_order.sql');
        expect(sql).toMatch(
            /COALESCE\(cc\."mcbuReturnAmt",\s*0\)\s*-\s*COALESCE\(cc\."csfReturnAmt",\s*0\)\s*\)\s*as mcbu_return_amount/
        );
    });

    test('the last migration that redefines fn_get_daily_collection_sheet_v2 keeps the CSF subtraction', () => {
        const files = fs
            .readdirSync(dir)
            .filter((f) => /^\d{3}_.*\.sql$/.test(f))
            .filter((f) => /CREATE OR REPLACE FUNCTION public\.fn_get_daily_collection_sheet_v2/.test(read(f)))
            .sort();
        const last = files[files.length - 1];
        expect({ last, ok: /csfReturnAmt",\s*0\)\s*\)\s*as mcbu_return_amount/.test(read(last)) }).toEqual({ last, ok: true });
    });

    test('028 supersedes 027 (027 removed)', () => {
        expect(fs.existsSync(path.join(dir, '027_fix_dcs_wtax_other_receipts.sql'))).toBe(false);
        expect(read('028_add_dcs_other_receipt_types.sql')).toContain("'witheld_tax'");
    });
});
