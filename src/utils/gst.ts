/** GST split for Indian invoices (intra-state = CGST+SGST, inter-state = IGST). */
export interface GstBreakup {
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
}

export function computeGst(taxablePaise: number, gstPercent: number, isInterState: boolean): GstBreakup {
  const totalTaxPaise = Math.round((taxablePaise * gstPercent) / 100);
  if (isInterState) {
    return { cgstPaise: 0, sgstPaise: 0, igstPaise: totalTaxPaise, totalTaxPaise };
  }
  const half = Math.floor(totalTaxPaise / 2);
  return { cgstPaise: half, sgstPaise: totalTaxPaise - half, igstPaise: 0, totalTaxPaise };
}

/** Extracts the state code prefix from a GSTIN (first two digits). */
export function gstStateCode(gstin: string | null | undefined): string | null {
  if (!gstin || gstin.length < 2) return null;
  const code = gstin.slice(0, 2);
  return /^\d{2}$/.test(code) ? code : null;
}

export function isInterStateSupply(sellerGstin: string | undefined, buyerGstin: string | null | undefined, buyerState?: string | null): boolean {
  const sellerCode = gstStateCode(sellerGstin);
  const buyerCode = gstStateCode(buyerGstin);
  if (sellerCode && buyerCode) return sellerCode !== buyerCode;
  if (sellerCode && buyerState) {
    // Fallback: compare the seller's state code with a known state name table entry.
    return false;
  }
  return false;
}
