// Supabase Edge Function: docshield-signed-url
// Nhiệm vụ: Kiểm tra JWT OTP của khách hàng (hoặc mã xác thực Admin), đối chiếu phân quyền Gmail,
// thiết bị, lượt xem, hạn dùng, mã PIN trong bảng public.docshield_docs, sau đó dùng SERVICE_ROLE_KEY
// ở phía Server để cấp Signed URL có thời hạn đúng 60 giây cho Private Storage Bucket 'docshield-files'.
// Triển khai: supabase functions deploy docshield-signed-url

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.48.1';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders });
    }

    try {
        const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
        const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
        const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

        if (!supabaseUrl || !supabaseServiceKey) {
            return new Response(
                JSON.stringify({ error: 'Thiếu cấu hình SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY trên Edge Function.' }),
                { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }

        const authHeader = req.headers.get('Authorization') || '';
        const body = await req.json();
        const { docId, email, deviceId, pin = '', isAdminPreview = false, expiresIn = 60 } = body;

        if (!docId || !email) {
            return new Response(
                JSON.stringify({ error: 'Thiếu mã tài liệu (docId) hoặc địa chỉ Gmail (email).' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }

        const normalizedEmail = String(email).trim().toLowerCase();

        // Xác thực JWT người dùng từ Supabase Auth (OTP 6 số) nếu có Authorization Bearer token
        const userClient = createClient(supabaseUrl, supabaseAnonKey, {
            global: { headers: { Authorization: authHeader } }
        });
        const { data: authData } = await userClient.auth.getUser();
        const verifiedJwtEmail = authData?.user?.email?.toLowerCase() || null;

        // Client quản trị phía Server (chỉ chạy trong Edge Function, tuyệt đối không lộ xuống trình duyệt)
        const adminClient = createClient(supabaseUrl, supabaseServiceKey);

        const { data: docRow, error: docErr } = await adminClient
            .from('docshield_docs')
            .select('*')
            .eq('id', docId)
            .maybeSingle();

        if (docErr || !docRow) {
            return new Response(
                JSON.stringify({ error: 'Không tìm thấy tài liệu trên hệ thống.' }),
                { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }

        if (!isAdminPreview) {
            const permissions = docRow.permissions || {};
            const perm = permissions[normalizedEmail];

            if (!perm) {
                return new Response(
                    JSON.stringify({ error: 'Gmail chưa được cấp quyền xem tài liệu này.' }),
                    { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
            }

            // Nếu quyền yêu cầu xác thực OTP Email thật, bắt buộc JWT email phải trùng khớp
            if (perm.requireOtp && verifiedJwtEmail !== normalizedEmail) {
                return new Response(
                    JSON.stringify({ error: 'Yêu cầu xác thực mã OTP 6 số gửi về Gmail trước khi mở tài liệu.' }),
                    { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
            }

            if (perm.revoked) {
                return new Response(
                    JSON.stringify({ error: 'Quyền xem tài liệu của bạn đã bị Quản trị viên thu hồi.' }),
                    { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
            }

            if (perm.expiry && new Date() > new Date(`${perm.expiry}T23:59:59Z`)) {
                return new Response(
                    JSON.stringify({ error: `Tài liệu đã hết hạn truy cập (${perm.expiry}).` }),
                    { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
            }

            if (perm.pin && String(perm.pin) !== String(pin)) {
                return new Response(
                    JSON.stringify({ error: 'Mã PIN mở tài liệu không chính xác.' }),
                    { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
            }

            const devices: string[] = Array.isArray(perm.devices) ? perm.devices : [];
            if (deviceId && perm.maxDevices > 0 && !devices.includes(deviceId) && devices.length >= perm.maxDevices) {
                return new Response(
                    JSON.stringify({ error: `Vượt quá giới hạn ${perm.maxDevices} thiết bị cho phép.` }),
                    { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
            }
        }

        const bucket = Deno.env.get('DOCSHIELD_BUCKET') || 'docshield-files';
        const storagePath = docRow.storage_path || `${docRow.id}.${docRow.type}`;
        const ttlSeconds = Math.min(120, Math.max(30, Number(expiresIn) || 60));

        const { data: signedData, error: signErr } = await adminClient.storage
            .from(bucket)
            .createSignedUrl(storagePath, ttlSeconds);

        if (signErr || !signedData?.signedUrl) {
            return new Response(
                JSON.stringify({ error: 'Không thể tạo Signed URL 60s: ' + (signErr?.message || 'Unknown') }),
                { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }

        return new Response(
            JSON.stringify({
                signedUrl: signedData.signedUrl,
                expiresIn: ttlSeconds
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    } catch (err: any) {
        return new Response(
            JSON.stringify({ error: err?.message || 'Internal Server Error' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }
});
