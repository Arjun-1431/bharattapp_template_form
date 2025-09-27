// /src/app/api/update-business-shopify/route.js
import { NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import db from "@/app/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const s3 = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});
const s3Url = (key) =>
  `https://${process.env.S3_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;

export async function POST(req) {
  try {
    const form = await req.formData();
    const orderId = form.get("orderId");
    const businessName = form.get("businessName") ?? "";
    const icons = form.get("icons") ?? "[]";
    const customerNames = form.get("customerNames") ?? "[]";

    if (!orderId) return NextResponse.json({ success: false, message: "orderId required" }, { status: 400 });

    // Pick first logo_* and first upi_*
    let logoFile = null, upiFile = null;
    for (const [k, v] of form.entries()) {
      if (!(v instanceof File)) continue;
      if (!logoFile && k.startsWith("file_")) logoFile = v;
      if (!upiFile && k.startsWith("upi_")) upiFile = v;
      if (logoFile && upiFile) break;
    }

    let logoUrl = "", upiUrl = "";
    if (logoFile) {
      const key = `logos/${orderId}-${Date.now()}-${logoFile.name}`;
      const body = Buffer.from(await logoFile.arrayBuffer());
      await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET_NAME, Key: key, Body: body, ContentType: logoFile.type }));
      logoUrl = s3Url(key);
    }
    if (upiFile) {
      const key = `upi/${orderId}-${Date.now()}-${upiFile.name}`;
      const body = Buffer.from(await upiFile.arrayBuffer());
      await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET_NAME, Key: key, Body: body, ContentType: upiFile.type }));
      upiUrl = s3Url(key);
    }

    // Optional: first non-empty name for Business Card
    let nameForCard = "";
    try {
      const arr = JSON.parse(customerNames);
      if (Array.isArray(arr)) nameForCard = (arr.find(x => (x ?? "").toString().trim() !== "") || "").toString().trim();
    } catch {}

    const sets = ["business_name = ?", "icon = ?"];
    const params = [businessName, icons];
    if (logoUrl) { sets.push("logo_url = ?"); params.push(logoUrl); }
    if (upiUrl)  { sets.push("confirm_img = ?"); params.push(upiUrl); }
    if (nameForCard) { sets.push("customer_name = ?"); params.push(nameForCard); }
    params.push(orderId);

    const sql = `UPDATE nextjsdb.orders_shopify SET ${sets.join(", ")} WHERE order_name = ? LIMIT 1`;
    const [result] = await db.query(sql, params);

    return NextResponse.json({ success: true, message: "Saved", affectedRows: result?.affectedRows ?? 0, logoUrl, upiUrl });
  } catch (e) {
    console.error("update-business-shopify error:", e);
    return NextResponse.json({ success: false, message: "Server error" }, { status: 500 });
  }
}
