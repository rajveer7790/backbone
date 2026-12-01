/* Shared GST price/profit formula — used by calc.html and the calculator drawer in the invoice. */
window.profitCalc = function (i) {
  const purchase = Number(i.purchase);
  const purchaseGST = Number(i.purchaseGST) / 100;
  const saleGST = Number(i.saleGST) / 100;
  const profitRate = Number(i.profit) / 100;
  const expenses = Number(i.expenses);
  if ([purchase, purchaseGST, saleGST, profitRate, expenses].some(v => !Number.isFinite(v) || v < 0) || purchase <= 0) return null;

  const purchaseBase = purchase / (1 + purchaseGST);       // purchase value excluding GST
  const inputGST = purchase - purchaseBase;                // GST paid on purchase
  const inputCredit = i.itc ? inputGST : 0;                // eligible ITC
  const investment = purchase + expenses;                  // total cash invested
  const actualCost = investment - inputCredit;             // effective cost after ITC
  const requiredProfit = investment * profitRate;          // profit on total investment
  const sellingBase = actualCost + requiredProfit;         // selling price before GST
  const outputGST = sellingBase * saleGST;                 // GST charged to customer
  const invoiceTotal = sellingBase + outputGST;            // final invoice amount
  const netGST = Math.max(0, outputGST - inputCredit);     // GST payable after ITC
  const unusedCredit = Math.max(0, inputCredit - outputGST);
  const finalProfit = invoiceTotal - investment - netGST + unusedCredit;
  const cashProfit = invoiceTotal - investment - netGST;
  return { purchase, purchaseBase, inputGST, inputCredit, expenses, investment, actualCost, sellingBase,
    outputGST, invoiceTotal, netGST, unusedCredit, finalProfit, cashProfit, pct: finalProfit / investment * 100 };
};
