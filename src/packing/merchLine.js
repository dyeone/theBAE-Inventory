// A line of merch in a box (a shirt from the website, api/_lib/merch.js): its
// SKU, or ''. It rides as a placeholder row like any line without a plant, but
// there's no plant to find, link, tag or label — the packer just ticks it.
export const merchSku = (item) => item?.shopify?.merch || '';
