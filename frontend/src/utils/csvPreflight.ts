export const REQUIRED_COLUMNS = [
  "invoice_number",
  "issue_date",
  "due_date",
  "seller_name",
  "seller_gstin",
  "buyer_name",
  "buyer_email",
  "buyer_gstin",
  "buyer_address",
  "item_description",
  "hsn_sac",
  "quantity",
  "unit_price",
  "tax_type",
  "gst_rate",
] as const;

export interface PreflightPreviewRow {
  invoice_number: string;
  buyer_name: string;
  tax_type: "INTRA" | "INTER";
  gst_rate: number;
  total_amount: number;
}

export interface PreflightResult {
  validCount: number;
  errorCount: number;
  errors: Array<{ row: number; error: string }>;
  estimatedSubtotal: number;
  estimatedTax: number;
  estimatedTotal: number;
  previewRows: PreflightPreviewRow[];
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function preflightParseCsv(csvText: string): PreflightResult {
  const rawLines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);

  if (rawLines.length === 0) {
    return {
      validCount: 0,
      errorCount: 1,
      errors: [{ row: 0, error: "CSV file is empty." }],
      estimatedSubtotal: 0,
      estimatedTax: 0,
      estimatedTotal: 0,
      previewRows: [],
    };
  }

  const headers = splitCsvLine(rawLines[0]);
  const missingCols = REQUIRED_COLUMNS.filter((c) => !headers.includes(c));
  if (missingCols.length > 0) {
    return {
      validCount: 0,
      errorCount: 1,
      errors: [
        {
          row: 1,
          error: `Missing required CSV columns: ${missingCols.join(", ")}`,
        },
      ],
      estimatedSubtotal: 0,
      estimatedTax: 0,
      estimatedTotal: 0,
      previewRows: [],
    };
  }

  const colIndex = new Map<string, number>();
  headers.forEach((h, idx) => colIndex.set(h, idx));

  const requiredText = [
    "invoice_number",
    "issue_date",
    "due_date",
    "seller_name",
    "seller_gstin",
    "buyer_name",
    "buyer_email",
    "buyer_address",
    "item_description",
    "hsn_sac",
    "tax_type",
  ] as const;

  let validCount = 0;
  let errorCount = 0;
  const errors: Array<{ row: number; error: string }> = [];
  let estimatedSubtotal = 0;
  let estimatedTax = 0;
  let estimatedTotal = 0;
  const previewRows: PreflightPreviewRow[] = [];

  for (let i = 1; i < rawLines.length; i++) {
    const rowNum = i + 1;
    const cells = splitCsvLine(rawLines[i]);
    const get = (col: string) => (cells[colIndex.get(col) ?? -1] ?? "").trim();

    let rowErr = "";
    for (const field of requiredText) {
      if (!get(field)) {
        rowErr = `Missing required field '${field}'`;
        break;
      }
    }

    const taxType = get("tax_type").toUpperCase();
    if (!rowErr && taxType !== "INTRA" && taxType !== "INTER") {
      rowErr = `Invalid tax_type '${get("tax_type")}' (expected INTRA or INTER)`;
    }

    const qty = Number(get("quantity"));
    const price = Number(get("unit_price"));
    const gstRate = Number(get("gst_rate"));

    if (!rowErr && (!Number.isFinite(qty) || qty <= 0)) {
      rowErr = "quantity must be greater than zero";
    } else if (!rowErr && (!Number.isFinite(price) || price <= 0)) {
      rowErr = "unit_price must be greater than zero";
    } else if (!rowErr && (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100)) {
      rowErr = "gst_rate must be between 0 and 100";
    }

    if (rowErr) {
      errorCount++;
      if (errors.length < 10) {
        errors.push({ row: rowNum, error: rowErr });
      }
      continue;
    }

    const subtotal = Math.round(qty * price * 100) / 100;
    const tax = Math.round(((subtotal * gstRate) / 100) * 100) / 100;
    const total = Math.round((subtotal + tax) * 100) / 100;

    validCount++;
    estimatedSubtotal += subtotal;
    estimatedTax += tax;
    estimatedTotal += total;

    if (previewRows.length < 5) {
      previewRows.push({
        invoice_number: get("invoice_number"),
        buyer_name: get("buyer_name"),
        tax_type: taxType as "INTRA" | "INTER",
        gst_rate: gstRate,
        total_amount: total,
      });
    }
  }

  return {
    validCount,
    errorCount,
    errors,
    estimatedSubtotal: Math.round(estimatedSubtotal * 100) / 100,
    estimatedTax: Math.round(estimatedTax * 100) / 100,
    estimatedTotal: Math.round(estimatedTotal * 100) / 100,
    previewRows,
  };
}
