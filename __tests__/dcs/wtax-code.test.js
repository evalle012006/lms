import fs from 'fs';
import path from 'path';
import { isWTaxCode055, WTAX_CODE_SQL_PATTERN } from '@/lib/wtax-code';

describe('Code 055 W/Tax matching', () => {
    test.each([
        ['055', true],
        ['055 - Employers Contribution (ER)', true],
        ['  055 - Witheld Tax ', true],
        ['055-1', true],
        ['0550', false],
        ['1055', false],
        ['55', false],
        ['', false],
        [null, false],
        [undefined, false],
    ])('%p -> %p', (code, expected) => {
        expect(isWTaxCode055(code)).toBe(expected);
    });

    test('SQL migration uses the same pattern', () => {
        const sql = fs.readFileSync(
            path.join(process.cwd(), 'database/dcs-cashbook-transactions-migration/025_fix_dcs_wtax_code_055.sql'),
            'utf8'
        );
        expect(sql).toContain(`v_wtax_code_re CONSTANT text := '${WTAX_CODE_SQL_PATTERN}'`);
    });

    test('025 migration has no mojibake', () => {
        const sql = fs.readFileSync(
            path.join(process.cwd(), 'database/dcs-cashbook-transactions-migration/025_fix_dcs_wtax_code_055.sql'),
            'utf8'
        );
        expect(sql).not.toMatch(/Ã|â€/);
    });
});
