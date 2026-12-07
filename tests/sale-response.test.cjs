const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
function load(file, dependencies = {}) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => dependencies[name], module, module.exports);
  return module.exports;
}
const helper = load('src/lib/sale-response.ts');
for (const key of ['message', 'Message', 'reason', 'error']) {
  test(`preserves ERP ${key}`, () => {
    assert.equal(helper.saleErrorMessage({ [key]: 'Stock unavailable' }), 'Stock unavailable');
  });
}
test('unexpected response does not claim a network failure or a successful sale', () => {
  assert.match(helper.saleErrorMessage({}), /ERP did not confirm/);
  assert.match(helper.saleErrorMessage('<html>error</html>'), /invalid sale response/);
});
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
for (const method of ['CARD', 'CASH-CAXTON', 'MPESA', 'CO-OP PDQ', 'EQUITY PDQ']) {
  for (const httpError of [false, true]) {
    test(`${method}: preserves ERP rejection on ${httpError ? 'HTTP error' : 'HTTP 200'}`, async () => {
      const rejection = { status: 'failed', message: 'Stock unavailable' };
      const actions = load('src/hawk-tuah/actions/enhancedSubmission.ts', {
        axios: { default: {
          postForm: async (_url, form) => {
            assert.equal(form.get('tp'), 'booking-cash-payment');
            assert.equal(form.get('ttp'), method);
            assert.equal(JSON.parse(form.get('pospayments'))[0].Transtype, method);
            if (httpError) throw { response: { data: rejection } };
            return { data: rejection };
          },
          isAxiosError: e => !!e.response,
        } },
        '../../lib/sale-response': helper,
        '../utils/enhancedSubmissionCalculator': {
          calculateSubmissionData: () => ({ items: [], totals: { final_total: 50 } }),
          formatItemsForSubmission: () => [], logSubmissionData: () => {},
        },
      });
      const result = actions.submit_direct_sale_request_enhanced('https://example.test/', 'test', '1', 'cashier', [], {}, [{ paymentType: method, payments: [{ TransAmount: '50' }] }], 'CASH SALE-POS', 'test-sale', '');
      if (httpError) await assert.rejects(result, /Stock unavailable/);
      else assert.deepEqual(await result, rejection);
    });
  }
}

test('partial POS insert is not represented as a completed receipt', () => {
  const message = helper.saleErrorMessage({
    message: 'Failed', invNo: '0', delNo: '0', posSaleInsertId: 111888,
    '0': { rcp_no: '248831', status: '1' },
  });
  assert.match(message, /POS record 111888, receipt reference 248831/);
  assert.match(message, /No invoice was confirmed/);
  assert.match(message, /do not take payment again/);
});
test('partial failure preserves a specific ERP reason', () => {
  assert.match(helper.saleErrorMessage({ message: 'Failed', invNo: 0, posSaleInsertId: 1, reason: 'Posting rejected' }), /Posting rejected/);
});

const successfulSale = { message: 'Success', invNo: '123', '0': { payments: '[]', pitems: '[]' } };
test('receipt requires explicit success, invoice number, and readable sale data', () => {
  assert.equal(helper.isSaleSuccess(successfulSale), true);
  for (const patch of [
    { message: 'Failed' }, { status: 'Failed' }, { message: {} },
    { invNo: '0' }, { invNo: null }, { invNo: '' }, { offline: true },
    { '0': null }, { '0': { payments: '{}', pitems: '[]' } },
    { '0': { payments: '[]', pitems: 'broken' } },
  ]) assert.equal(helper.isSaleSuccess({ ...successfulSale, ...patch }), false);
});
test('mixed response casing cannot conceal a failure', () => {
  assert.equal(helper.isSaleSuccess({ ...successfulSale, Message: ' Failed ' }), false);
  assert.equal(helper.isSaleSuccess({ ...successfulSale, message: ' SUCCESS ' }), true);
});
test('specific error takes priority over generic Failed', () => {
  assert.equal(helper.saleErrorMessage({ message: 'Failed', reason: 'Shift closed' }), 'Shift closed');
});
