// ═══════════════════════════════════════════════════════════════
//  LAMWIRE — sync API (ASP.NET 4.8, compiled at runtime by IIS; C# 5 syntax only)
//
//  The server never sees note content or the user's password:
//  · The app derives two keys from the password on the device (PBKDF2 → HKDF):
//    an auth key (sent here, stored only as a salted PBKDF2 hash) and a wrap key (never sent).
//  · Notes are encrypted on the device with a random vault key (AES-256-GCM).
//    The vault key is stored here only in wrapped (encrypted) form.
//  · This API stores opaque encrypted blobs under App_Data, which IIS never serves.
//
//  Routes (all JSON): GET status · POST prelogin · POST register · POST login · POST logout
//                     GET sync?since=N · POST push · POST recover · POST password
//                     GET account · POST totp-setup · POST totp-enable · POST totp-disable  (two-step login, RFC 6238)
// ═══════════════════════════════════════════════════════════════
using System;
using System.Collections;
using System.Collections.Generic;
using System.Configuration;
using System.Data;
using System.Data.SqlClient;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web;
using System.Web.Script.Serialization;

namespace Lamwire
{
    public class ApiException : Exception
    {
        public int Status;
        public string Code;
        public ApiException(int status, string code) : base(code) { Status = status; Code = code; }
    }

    public class Api : IHttpHandler
    {
        public bool IsReusable { get { return true; } }

        const int ServerIterations = 100000;      // server-side PBKDF2 over the client's auth key
        const int MinClientIterations = 100000;
        const int MaxClientIterations = 5000000;
        const int MaxItemBytes = 12 * 1024 * 1024; // one encrypted note (images are inlined in notes)
        const int MaxPullBytes = 16 * 1024 * 1024; // pull responses are paged at roughly this size
        const int SessionDays = 30;
        const int FailWindowMinutes = 15;
        const int MaxFailsPerUser = 8;
        const int MaxFailsPerIp = 30;

        static readonly object SchemaLock = new object();
        static volatile bool _schemaReady;
        static readonly Regex UserRx = new Regex("^[A-Za-z0-9._-]{3,64}$");

        // ── entry ──
        public void ProcessRequest(HttpContext ctx)
        {
            HttpResponse res = ctx.Response;
            res.ContentType = "application/json; charset=utf-8";
            res.Cache.SetCacheability(HttpCacheability.NoCache);
            res.Cache.SetNoStore();

            res.TrySkipIisCustomErrors = true;
            ApplyCors(ctx);
            if (ctx.Request.HttpMethod == "OPTIONS") { res.StatusCode = 204; return; }

            try
            {
                EnsureSchema();
                string action = ctx.Request.Path;
                int slash = action.LastIndexOf('/');
                action = (slash >= 0 ? action.Substring(slash + 1) : action).ToLowerInvariant();
                bool post = ctx.Request.HttpMethod == "POST";
                object result;
                switch (action)
                {
                    case "status": result = Status(); break;
                    case "prelogin": RequirePost(post); result = Prelogin(ctx, Body(ctx)); break;
                    case "register": RequirePost(post); result = Register(ctx, Body(ctx)); break;
                    case "login": RequirePost(post); result = Login(ctx, Body(ctx)); break;
                    case "logout": RequirePost(post); result = Logout(ctx); break;
                    case "sync": result = Pull(ctx); break;
                    case "push": RequirePost(post); result = Push(ctx, Body(ctx)); break;
                    case "recover": RequirePost(post); result = Recover(ctx, Body(ctx)); break;
                    case "password": RequirePost(post); result = ChangePassword(ctx, Body(ctx)); break;
                    case "account": result = Account(ctx); break;
                    case "totp-setup": RequirePost(post); result = TotpSetup(ctx); break;
                    case "totp-enable": RequirePost(post); result = TotpEnable(ctx, Body(ctx)); break;
                    case "totp-disable": RequirePost(post); result = TotpDisable(ctx, Body(ctx)); break;
                    default: throw new ApiException(404, "not_found");
                }
                Write(res, 200, result);
            }
            catch (ApiException e)
            {
                Dictionary<string, object> err = new Dictionary<string, object>();
                err["error"] = e.Code;
                Write(res, e.Status, err);
            }
            catch (Exception e)
            {
                // Details stay in the server log, never in the response
                System.Diagnostics.Trace.TraceError("Lamwire API: " + e);
                Dictionary<string, object> err = new Dictionary<string, object>();
                err["error"] = "server_error";
                Write(res, 500, err);
            }
        }

        // ── actions ──
        object Status()
        {
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["ok"] = true;
            r["app"] = "lamwire";
            r["registrationOpen"] = RegistrationOpen();
            return r;
        }

        object Prelogin(HttpContext ctx, Dictionary<string, object> b)
        {
            string user = UserName(b);
            Dictionary<string, object> r = new Dictionary<string, object>();
            using (SqlConnection c = Open())
            {
                SqlCommand cmd = Cmd(c, "SELECT Salt, Iter FROM LwUsers WHERE Username=@u");
                cmd.Parameters.AddWithValue("@u", user);
                using (SqlDataReader rd = cmd.ExecuteReader())
                {
                    if (rd.Read()) { r["salt"] = rd.GetString(0); r["iter"] = rd.GetInt32(1); return r; }
                }
            }
            // Unknown user: answer with a stable fake salt so usernames cannot be probed
            r["salt"] = Convert.ToBase64String(Slice(Hmac(Secret(), "salt:" + user.ToLowerInvariant()), 16));
            r["iter"] = 600000;
            return r;
        }

        object Register(HttpContext ctx, Dictionary<string, object> b)
        {
            if (!RegistrationOpen()) throw new ApiException(403, "registration_closed");
            string user = UserName(b);
            string salt = B64(b, "salt", 16, 16);
            int iter = Iter(b);
            byte[] auth = Convert.FromBase64String(B64(b, "auth", 32, 32));
            string vk = B64(b, "vk", 28, 200);
            string rvk = B64(b, "rvk", 28, 200);
            byte[] rauth = Convert.FromBase64String(B64(b, "rauth", 32, 32));

            byte[] authSalt = Rand(16), recSalt = Rand(16);
            using (SqlConnection c = Open())
            {
                SqlCommand cmd = Cmd(c, @"IF EXISTS (SELECT 1 FROM LwUsers WHERE Username=@u) SELECT -1 ELSE BEGIN
                    INSERT INTO LwUsers (Username, Salt, Iter, AuthHash, AuthSalt, VaultKey, RecVaultKey, RecHash, RecSalt, Rev, CreatedAt)
                    VALUES (@u, @s, @i, @ah, @as, @vk, @rvk, @rh, @rs, 0, SYSUTCDATETIME()); SELECT CAST(SCOPE_IDENTITY() AS INT) END");
                cmd.Parameters.AddWithValue("@u", user);
                cmd.Parameters.AddWithValue("@s", salt);
                cmd.Parameters.AddWithValue("@i", iter);
                cmd.Parameters.AddWithValue("@ah", Convert.ToBase64String(Pbkdf2(auth, authSalt)));
                cmd.Parameters.AddWithValue("@as", Convert.ToBase64String(authSalt));
                cmd.Parameters.AddWithValue("@vk", vk);
                cmd.Parameters.AddWithValue("@rvk", rvk);
                cmd.Parameters.AddWithValue("@rh", Convert.ToBase64String(Pbkdf2(rauth, recSalt)));
                cmd.Parameters.AddWithValue("@rs", Convert.ToBase64String(recSalt));
                int id = Convert.ToInt32(cmd.ExecuteScalar());
                if (id < 0) throw new ApiException(409, "user_exists");
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["token"] = NewSession(c, id);
                return r;
            }
        }

        object Login(HttpContext ctx, Dictionary<string, object> b)
        {
            string user = UserName(b);
            byte[] auth = Convert.FromBase64String(B64(b, "auth", 32, 32));
            string ip = ClientIp(ctx);
            using (SqlConnection c = Open())
            {
                CheckThrottle(c, ip, user);
                SqlCommand cmd = Cmd(c, "SELECT Id, AuthHash, AuthSalt, VaultKey, TotpSecret FROM LwUsers WHERE Username=@u");
                cmd.Parameters.AddWithValue("@u", user);
                int id = 0; string hash = null, hsalt = null, vk = null, totp = null;
                using (SqlDataReader rd = cmd.ExecuteReader())
                {
                    if (rd.Read()) { id = rd.GetInt32(0); hash = rd.GetString(1); hsalt = rd.GetString(2); vk = rd.GetString(3); totp = rd.IsDBNull(4) ? null : rd.GetString(4); }
                }
                // Same work whether or not the user exists (no timing difference)
                byte[] calc = Pbkdf2(auth, hsalt != null ? Convert.FromBase64String(hsalt) : new byte[16]);
                bool ok = hash != null && FixedEquals(calc, Convert.FromBase64String(hash));
                if (!ok) { LogAttempt(c, ip, user, false); throw new ApiException(401, "bad_credentials"); }
                // Two-step login: the password alone is not enough
                if (totp != null)
                {
                    string code = b.ContainsKey("totp") ? (b["totp"] as string ?? "").Replace(" ", "") : "";
                    if (code.Length == 0) throw new ApiException(401, "totp_required");
                    if (!CheckTotp(c, id, totp, code)) { LogAttempt(c, ip, user, false); throw new ApiException(401, "bad_totp"); }
                }
                LogAttempt(c, ip, user, true);
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["token"] = NewSession(c, id);
                r["vk"] = vk;
                return r;
            }
        }

        object Logout(HttpContext ctx)
        {
            string token = BearerToken(ctx);
            if (token != null)
            {
                using (SqlConnection c = Open())
                {
                    SqlCommand cmd = Cmd(c, "DELETE FROM LwSessions WHERE TokenHash=@t");
                    cmd.Parameters.AddWithValue("@t", Sha256Hex(token));
                    cmd.ExecuteNonQuery();
                }
            }
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["ok"] = true;
            return r;
        }

        object Pull(HttpContext ctx)
        {
            using (SqlConnection c = Open())
            {
                int uid = Authenticate(c, ctx);
                long since = 0;
                long.TryParse(ctx.Request.QueryString["since"] ?? "0", out since);
                SqlCommand cmd = Cmd(c, "SELECT ItemId, Rev, UpdatedAt, Deleted FROM LwItems WHERE UserId=@u AND Rev>@s ORDER BY Rev");
                cmd.Parameters.AddWithValue("@u", uid);
                cmd.Parameters.AddWithValue("@s", since);
                List<object> items = new List<object>();
                long last = since; long bytes = 0; bool more = false;
                List<object[]> rows = new List<object[]>();
                using (SqlDataReader rd = cmd.ExecuteReader())
                {
                    while (rd.Read()) rows.Add(new object[] { rd.GetString(0), rd.GetInt64(1), rd.GetInt64(2), rd.GetBoolean(3) });
                }
                foreach (object[] row in rows)
                {
                    if (bytes > MaxPullBytes && items.Count > 0) { more = true; break; }
                    Dictionary<string, object> it = new Dictionary<string, object>();
                    it["id"] = row[0]; it["rev"] = row[1]; it["updatedAt"] = row[2]; it["deleted"] = row[3];
                    if (!(bool)row[3])
                    {
                        string data = ReadBlob(uid, (string)row[0]);
                        if (data == null) continue;    // blob missing: skip rather than send garbage
                        it["data"] = data;
                        bytes += data.Length;
                    }
                    items.Add(it);
                    last = (long)row[1];
                }
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["items"] = items;
                r["rev"] = more ? last : Math.Max(last, CurrentRev(c, uid));
                r["more"] = more;
                return r;
            }
        }

        object Push(HttpContext ctx, Dictionary<string, object> b)
        {
            using (SqlConnection c = Open())
            {
                int uid = Authenticate(c, ctx);
                ArrayList list = b.ContainsKey("items") ? b["items"] as ArrayList : null;
                if (list == null || list.Count > 2000) throw new ApiException(400, "bad_items");
                List<object> accepted = new List<object>();
                List<object> rejected = new List<object>();
                foreach (object o in list)
                {
                    Dictionary<string, object> it = o as Dictionary<string, object>;
                    if (it == null) throw new ApiException(400, "bad_items");
                    string id = Str(it, "id", 1, 200);
                    long updatedAt = Convert.ToInt64(it.ContainsKey("updatedAt") ? it["updatedAt"] : 0);
                    bool deleted = it.ContainsKey("deleted") && Convert.ToBoolean(it["deleted"]);
                    string data = null;
                    if (!deleted)
                    {
                        data = it.ContainsKey("data") ? it["data"] as string : null;
                        if (data == null || data.Length < 16 || data.Length > MaxItemBytes || !IsBase64(data)) throw new ApiException(400, "bad_data");
                    }

                    using (SqlTransaction tx = c.BeginTransaction(IsolationLevel.Serializable))
                    {
                        SqlCommand q = Cmd(c, "SELECT UpdatedAt, Rev FROM LwItems WITH (UPDLOCK, HOLDLOCK) WHERE UserId=@u AND ItemId=@i", tx);
                        q.Parameters.AddWithValue("@u", uid);
                        q.Parameters.AddWithValue("@i", id);
                        long curAt = -1, curRev = 0;
                        using (SqlDataReader rd = q.ExecuteReader())
                        {
                            if (rd.Read()) { curAt = rd.GetInt64(0); curRev = rd.GetInt64(1); }
                        }
                        if (curAt > updatedAt)
                        {
                            tx.Rollback();
                            Dictionary<string, object> rj = new Dictionary<string, object>();
                            rj["id"] = id; rj["rev"] = curRev;
                            rejected.Add(rj);
                            continue;
                        }
                        SqlCommand rev = Cmd(c, "UPDATE LwUsers SET Rev=Rev+1 OUTPUT inserted.Rev WHERE Id=@u", tx);
                        rev.Parameters.AddWithValue("@u", uid);
                        long newRev = Convert.ToInt64(rev.ExecuteScalar());

                        if (deleted) DeleteBlob(uid, id); else WriteBlob(uid, id, data);

                        SqlCommand up = Cmd(c, curAt < 0
                            ? "INSERT INTO LwItems (UserId, ItemId, Rev, UpdatedAt, Deleted, Size) VALUES (@u, @i, @r, @t, @d, @z)"
                            : "UPDATE LwItems SET Rev=@r, UpdatedAt=@t, Deleted=@d, Size=@z WHERE UserId=@u AND ItemId=@i", tx);
                        up.Parameters.AddWithValue("@u", uid);
                        up.Parameters.AddWithValue("@i", id);
                        up.Parameters.AddWithValue("@r", newRev);
                        up.Parameters.AddWithValue("@t", updatedAt);
                        up.Parameters.AddWithValue("@d", deleted);
                        up.Parameters.AddWithValue("@z", data == null ? 0 : data.Length);
                        up.ExecuteNonQuery();
                        tx.Commit();

                        Dictionary<string, object> ac = new Dictionary<string, object>();
                        ac["id"] = id; ac["rev"] = newRev;
                        accepted.Add(ac);
                    }
                }
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["accepted"] = accepted;
                r["rejected"] = rejected;
                return r;
            }
        }

        // Recovery key → a session plus the vault key wrapped with the recovery key; the app then sets a new password
        object Recover(HttpContext ctx, Dictionary<string, object> b)
        {
            string user = UserName(b);
            byte[] rauth = Convert.FromBase64String(B64(b, "rauth", 32, 32));
            string ip = ClientIp(ctx);
            using (SqlConnection c = Open())
            {
                CheckThrottle(c, ip, user);
                SqlCommand cmd = Cmd(c, "SELECT Id, RecHash, RecSalt, RecVaultKey FROM LwUsers WHERE Username=@u");
                cmd.Parameters.AddWithValue("@u", user);
                int id = 0; string hash = null, hsalt = null, rvk = null;
                using (SqlDataReader rd = cmd.ExecuteReader())
                {
                    if (rd.Read()) { id = rd.GetInt32(0); hash = rd.GetString(1); hsalt = rd.GetString(2); rvk = rd.GetString(3); }
                }
                byte[] calc = Pbkdf2(rauth, hsalt != null ? Convert.FromBase64String(hsalt) : new byte[16]);
                bool ok = hash != null && FixedEquals(calc, Convert.FromBase64String(hash));
                LogAttempt(c, ip, user, ok);
                if (!ok) throw new ApiException(401, "bad_credentials");
                // The recovery key is the way back after losing both the password and the phone: it switches two-step off
                SqlCommand off = Cmd(c, "UPDATE LwUsers SET TotpSecret=NULL, TotpPending=NULL WHERE Id=@u");
                off.Parameters.AddWithValue("@u", id);
                off.ExecuteNonQuery();
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["token"] = NewSession(c, id);
                r["rvk"] = rvk;
                return r;
            }
        }

        // New password: new salt, new auth hash, vault key re-wrapped. Every other session is signed out.
        object ChangePassword(HttpContext ctx, Dictionary<string, object> b)
        {
            using (SqlConnection c = Open())
            {
                int uid = Authenticate(c, ctx);
                string salt = B64(b, "salt", 16, 16);
                int iter = Iter(b);
                byte[] auth = Convert.FromBase64String(B64(b, "auth", 32, 32));
                string vk = B64(b, "vk", 28, 200);
                byte[] authSalt = Rand(16);
                SqlCommand cmd = Cmd(c, "UPDATE LwUsers SET Salt=@s, Iter=@i, AuthHash=@ah, AuthSalt=@as, VaultKey=@vk WHERE Id=@u");
                cmd.Parameters.AddWithValue("@s", salt);
                cmd.Parameters.AddWithValue("@i", iter);
                cmd.Parameters.AddWithValue("@ah", Convert.ToBase64String(Pbkdf2(auth, authSalt)));
                cmd.Parameters.AddWithValue("@as", Convert.ToBase64String(authSalt));
                cmd.Parameters.AddWithValue("@vk", vk);
                cmd.Parameters.AddWithValue("@u", uid);
                cmd.ExecuteNonQuery();
                SqlCommand kill = Cmd(c, "DELETE FROM LwSessions WHERE UserId=@u AND TokenHash<>@t");
                kill.Parameters.AddWithValue("@u", uid);
                kill.Parameters.AddWithValue("@t", Sha256Hex(BearerToken(ctx)));
                kill.ExecuteNonQuery();
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["ok"] = true;
                return r;
            }
        }

        // ── two-step login (TOTP, RFC 6238: SHA-1, 6 digits, 30 s) ──
        object Account(HttpContext ctx)
        {
            using (SqlConnection c = Open())
            {
                int uid = Authenticate(c, ctx);
                SqlCommand cmd = Cmd(c, "SELECT Username, CASE WHEN TotpSecret IS NULL THEN 0 ELSE 1 END FROM LwUsers WHERE Id=@u");
                cmd.Parameters.AddWithValue("@u", uid);
                using (SqlDataReader rd = cmd.ExecuteReader())
                {
                    rd.Read();
                    Dictionary<string, object> r = new Dictionary<string, object>();
                    r["username"] = rd.GetString(0);
                    r["totp"] = rd.GetInt32(1) == 1;
                    return r;
                }
            }
        }

        object TotpSetup(HttpContext ctx)
        {
            using (SqlConnection c = Open())
            {
                int uid = Authenticate(c, ctx);
                string secret = Base32(Rand(20));
                SqlCommand cmd = Cmd(c, "UPDATE LwUsers SET TotpPending=@s OUTPUT inserted.Username WHERE Id=@u");
                cmd.Parameters.AddWithValue("@s", secret);
                cmd.Parameters.AddWithValue("@u", uid);
                string user = (string)cmd.ExecuteScalar();
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["secret"] = secret;
                r["uri"] = "otpauth://totp/Lamwire:" + Uri.EscapeDataString(user) + "?secret=" + secret + "&issuer=Lamwire&algorithm=SHA1&digits=6&period=30";
                return r;
            }
        }

        object TotpEnable(HttpContext ctx, Dictionary<string, object> b)
        {
            using (SqlConnection c = Open())
            {
                int uid = Authenticate(c, ctx);
                SqlCommand q = Cmd(c, "SELECT TotpPending FROM LwUsers WHERE Id=@u");
                q.Parameters.AddWithValue("@u", uid);
                object pending = q.ExecuteScalar();
                if (pending == null || pending is DBNull) throw new ApiException(400, "no_pending_totp");
                if (!CheckTotp(c, uid, (string)pending, Str(b, "code", 6, 8).Replace(" ", ""))) throw new ApiException(400, "bad_totp");
                SqlCommand cmd = Cmd(c, "UPDATE LwUsers SET TotpSecret=TotpPending, TotpPending=NULL WHERE Id=@u");
                cmd.Parameters.AddWithValue("@u", uid);
                cmd.ExecuteNonQuery();
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["ok"] = true;
                return r;
            }
        }

        object TotpDisable(HttpContext ctx, Dictionary<string, object> b)
        {
            using (SqlConnection c = Open())
            {
                int uid = Authenticate(c, ctx);
                SqlCommand q = Cmd(c, "SELECT TotpSecret FROM LwUsers WHERE Id=@u");
                q.Parameters.AddWithValue("@u", uid);
                object secret = q.ExecuteScalar();
                if (secret == null || secret is DBNull) throw new ApiException(400, "totp_off");
                if (!CheckTotp(c, uid, (string)secret, Str(b, "code", 6, 8).Replace(" ", ""))) throw new ApiException(400, "bad_totp");
                SqlCommand cmd = Cmd(c, "UPDATE LwUsers SET TotpSecret=NULL, TotpPending=NULL WHERE Id=@u");
                cmd.Parameters.AddWithValue("@u", uid);
                cmd.ExecuteNonQuery();
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["ok"] = true;
                return r;
            }
        }

        // Accepts the code for the current 30 s step or one step either side; a code can be used only once
        static bool CheckTotp(SqlConnection c, int uid, string secretB32, string code)
        {
            if (code.Length != 6) return false;
            foreach (char ch in code) if (ch < '0' || ch > '9') return false;
            byte[] key = Base32Decode(secretB32);
            long now = (long)Math.Floor((DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds / 30);
            for (long step = now - 1; step <= now + 1; step++)
            {
                if (!FixedEquals(Encoding.ASCII.GetBytes(TotpCode(key, step)), Encoding.ASCII.GetBytes(code))) continue;
                // Replay protection: the step must be newer than the last one used
                SqlCommand cmd = Cmd(c, "UPDATE LwUsers SET TotpLastStep=@s WHERE Id=@u AND (TotpLastStep IS NULL OR TotpLastStep < @s)");
                cmd.Parameters.AddWithValue("@s", step);
                cmd.Parameters.AddWithValue("@u", uid);
                return cmd.ExecuteNonQuery() == 1;
            }
            return false;
        }

        static string TotpCode(byte[] key, long step)
        {
            byte[] msg = new byte[8];
            for (int i = 7; i >= 0; i--) { msg[i] = (byte)(step & 0xff); step >>= 8; }
            byte[] h;
            using (HMACSHA1 mac = new HMACSHA1(key)) h = mac.ComputeHash(msg);
            int o = h[h.Length - 1] & 0x0f;
            int bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
            return (bin % 1000000).ToString("D6");
        }

        const string B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        static string Base32(byte[] data)
        {
            StringBuilder sb = new StringBuilder();
            int bits = 0, val = 0;
            foreach (byte x in data)
            {
                val = (val << 8) | x; bits += 8;
                while (bits >= 5) { sb.Append(B32[(val >> (bits - 5)) & 31]); bits -= 5; }
            }
            if (bits > 0) sb.Append(B32[(val << (5 - bits)) & 31]);
            return sb.ToString();
        }
        static byte[] Base32Decode(string s)
        {
            List<byte> outp = new List<byte>();
            int bits = 0, val = 0;
            foreach (char ch in s.ToUpperInvariant())
            {
                int v = B32.IndexOf(ch);
                if (v < 0) continue;
                val = (val << 5) | v; bits += 5;
                if (bits >= 8) { outp.Add((byte)((val >> (bits - 8)) & 0xff)); bits -= 8; }
            }
            return outp.ToArray();
        }

        // ── sessions & throttling ──
        static string NewSession(SqlConnection c, int uid)
        {
            string token = B64Url(Rand(32));
            SqlCommand cmd = Cmd(c, "INSERT INTO LwSessions (TokenHash, UserId, ExpiresAt, CreatedAt) VALUES (@t, @u, DATEADD(day, @d, SYSUTCDATETIME()), SYSUTCDATETIME())");
            cmd.Parameters.AddWithValue("@t", Sha256Hex(token));
            cmd.Parameters.AddWithValue("@u", uid);
            cmd.Parameters.AddWithValue("@d", SessionDays);
            cmd.ExecuteNonQuery();
            return token;
        }

        static int Authenticate(SqlConnection c, HttpContext ctx)
        {
            string token = BearerToken(ctx);
            if (token == null) throw new ApiException(401, "no_session");
            // Sliding expiry: every use extends the session
            SqlCommand cmd = Cmd(c, @"UPDATE LwSessions SET ExpiresAt=DATEADD(day, @d, SYSUTCDATETIME())
                OUTPUT inserted.UserId WHERE TokenHash=@t AND ExpiresAt>SYSUTCDATETIME()");
            cmd.Parameters.AddWithValue("@t", Sha256Hex(token));
            cmd.Parameters.AddWithValue("@d", SessionDays);
            object r = cmd.ExecuteScalar();
            if (r == null) throw new ApiException(401, "no_session");
            return Convert.ToInt32(r);
        }

        static void CheckThrottle(SqlConnection c, string ip, string user)
        {
            SqlCommand cmd = Cmd(c, @"DELETE FROM LwAttempts WHERE At < DATEADD(day, -1, SYSUTCDATETIME());
                SELECT SUM(CASE WHEN Uname=@n THEN 1 ELSE 0 END), SUM(CASE WHEN Ip=@ip THEN 1 ELSE 0 END)
                FROM LwAttempts WHERE Ok=0 AND At > DATEADD(minute, -@w, SYSUTCDATETIME())");
            cmd.Parameters.AddWithValue("@n", user.ToLowerInvariant());
            cmd.Parameters.AddWithValue("@ip", ip);
            cmd.Parameters.AddWithValue("@w", FailWindowMinutes);
            using (SqlDataReader rd = cmd.ExecuteReader())
            {
                if (rd.Read())
                {
                    int byUser = rd.IsDBNull(0) ? 0 : rd.GetInt32(0);
                    int byIp = rd.IsDBNull(1) ? 0 : rd.GetInt32(1);
                    if (byUser >= MaxFailsPerUser || byIp >= MaxFailsPerIp) throw new ApiException(429, "too_many_attempts");
                }
            }
        }

        static void LogAttempt(SqlConnection c, string ip, string user, bool ok)
        {
            SqlCommand cmd = Cmd(c, "INSERT INTO LwAttempts (Ip, Uname, At, Ok) VALUES (@ip, @n, SYSUTCDATETIME(), @ok)");
            cmd.Parameters.AddWithValue("@ip", ip);
            cmd.Parameters.AddWithValue("@n", user.ToLowerInvariant());
            cmd.Parameters.AddWithValue("@ok", ok);
            cmd.ExecuteNonQuery();
        }

        static long CurrentRev(SqlConnection c, int uid)
        {
            SqlCommand cmd = Cmd(c, "SELECT Rev FROM LwUsers WHERE Id=@u");
            cmd.Parameters.AddWithValue("@u", uid);
            return Convert.ToInt64(cmd.ExecuteScalar());
        }

        // Only the first account may register, unless Lamwire.AllowRegistration=true in secrets.config
        static bool RegistrationOpen()
        {
            if (string.Equals(ConfigurationManager.AppSettings["Lamwire.AllowRegistration"], "true", StringComparison.OrdinalIgnoreCase)) return true;
            using (SqlConnection c = Open())
            {
                return Convert.ToInt32(Cmd(c, "SELECT COUNT(*) FROM LwUsers").ExecuteScalar()) == 0;
            }
        }

        // ── blobs (App_Data is never served by IIS) ──
        static string BlobPath(int uid, string itemId)
        {
            string dir = Path.Combine(HttpRuntime.AppDomainAppPath, "App_Data", "blobs", uid.ToString());
            return Path.Combine(dir, Sha256Hex(itemId) + ".bin");
        }

        static void WriteBlob(int uid, string itemId, string data)
        {
            string path = BlobPath(uid, itemId);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            string tmp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            File.WriteAllText(tmp, data, Encoding.ASCII);
            if (File.Exists(path)) File.Replace(tmp, path, null); else File.Move(tmp, path);
        }

        static string ReadBlob(int uid, string itemId)
        {
            string path = BlobPath(uid, itemId);
            return File.Exists(path) ? File.ReadAllText(path, Encoding.ASCII) : null;
        }

        static void DeleteBlob(int uid, string itemId)
        {
            string path = BlobPath(uid, itemId);
            if (File.Exists(path)) File.Delete(path);
        }

        // ── schema (created on first request) ──
        static void EnsureSchema()
        {
            if (_schemaReady) return;
            lock (SchemaLock)
            {
                if (_schemaReady) return;
                using (SqlConnection c = Open())
                {
                    Cmd(c, @"
IF OBJECT_ID('LwUsers') IS NULL CREATE TABLE LwUsers (
    Id INT IDENTITY(1,1) PRIMARY KEY, Username NVARCHAR(64) NOT NULL UNIQUE,
    Salt VARCHAR(64) NOT NULL, Iter INT NOT NULL, AuthHash VARCHAR(128) NOT NULL, AuthSalt VARCHAR(64) NOT NULL,
    VaultKey VARCHAR(256) NOT NULL, RecVaultKey VARCHAR(256) NOT NULL, RecHash VARCHAR(128) NOT NULL, RecSalt VARCHAR(64) NOT NULL,
    Rev BIGINT NOT NULL DEFAULT 0, CreatedAt DATETIME2 NOT NULL);
IF OBJECT_ID('LwSessions') IS NULL CREATE TABLE LwSessions (
    TokenHash CHAR(64) NOT NULL PRIMARY KEY, UserId INT NOT NULL, ExpiresAt DATETIME2 NOT NULL, CreatedAt DATETIME2 NOT NULL);
IF OBJECT_ID('LwItems') IS NULL BEGIN
    CREATE TABLE LwItems (UserId INT NOT NULL, ItemId NVARCHAR(200) NOT NULL, Rev BIGINT NOT NULL, UpdatedAt BIGINT NOT NULL,
        Deleted BIT NOT NULL, Size INT NOT NULL, CONSTRAINT PK_LwItems PRIMARY KEY (UserId, ItemId));
    CREATE INDEX IX_LwItems_Rev ON LwItems (UserId, Rev);
END
IF OBJECT_ID('LwAttempts') IS NULL BEGIN
    CREATE TABLE LwAttempts (Id BIGINT IDENTITY(1,1) PRIMARY KEY, Ip VARCHAR(64) NOT NULL, Uname NVARCHAR(64) NOT NULL, At DATETIME2 NOT NULL, Ok BIT NOT NULL);
    CREATE INDEX IX_LwAttempts_At ON LwAttempts (At);
END
IF OBJECT_ID('LwMeta') IS NULL CREATE TABLE LwMeta ([Key] VARCHAR(64) NOT NULL PRIMARY KEY, Value VARCHAR(512) NOT NULL);
IF NOT EXISTS (SELECT 1 FROM LwMeta WHERE [Key]='secret') INSERT INTO LwMeta ([Key], Value) VALUES ('secret', @sec);
IF COL_LENGTH('LwUsers', 'TotpSecret') IS NULL ALTER TABLE LwUsers ADD TotpSecret VARCHAR(64) NULL, TotpPending VARCHAR(64) NULL, TotpLastStep BIGINT NULL;
DELETE FROM LwSessions WHERE ExpiresAt < SYSUTCDATETIME();", null, new SqlParameter("@sec", Convert.ToBase64String(Rand(32)))).ExecuteNonQuery();
                }
                _schemaReady = true;
            }
        }

        static byte[] _secret;
        static byte[] Secret()
        {
            if (_secret != null) return _secret;
            using (SqlConnection c = Open())
            {
                _secret = Convert.FromBase64String((string)Cmd(c, "SELECT Value FROM LwMeta WHERE [Key]='secret'").ExecuteScalar());
            }
            return _secret;
        }

        // ── helpers ──
        static SqlConnection Open()
        {
            ConnectionStringSettings cs = ConfigurationManager.ConnectionStrings["Lamwire"];
            if (cs == null || string.IsNullOrEmpty(cs.ConnectionString)) throw new ApiException(500, "not_configured");
            SqlConnection c = new SqlConnection(cs.ConnectionString);
            c.Open();
            return c;
        }

        static SqlCommand Cmd(SqlConnection c, string sql, SqlTransaction tx = null, params SqlParameter[] ps)
        {
            SqlCommand cmd = new SqlCommand(sql, c, tx);
            cmd.CommandTimeout = 30;
            foreach (SqlParameter p in ps) cmd.Parameters.Add(p);
            return cmd;
        }

        static void RequirePost(bool post) { if (!post) throw new ApiException(405, "method_not_allowed"); }

        static Dictionary<string, object> Body(HttpContext ctx)
        {
            if (ctx.Request.ContentLength > 40 * 1024 * 1024) throw new ApiException(413, "too_large");
            string json;
            using (StreamReader r = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) json = r.ReadToEnd();
            JavaScriptSerializer js = new JavaScriptSerializer();
            js.MaxJsonLength = int.MaxValue;
            Dictionary<string, object> d;
            try { d = js.Deserialize<Dictionary<string, object>>(json); }
            catch { throw new ApiException(400, "bad_json"); }
            if (d == null) throw new ApiException(400, "bad_json");
            return d;
        }

        static void Write(HttpResponse res, int status, object obj)
        {
            JavaScriptSerializer js = new JavaScriptSerializer();
            js.MaxJsonLength = int.MaxValue;
            res.StatusCode = status;
            res.Write(js.Serialize(obj));
        }

        static void ApplyCors(HttpContext ctx)
        {
            string origin = ctx.Request.Headers["Origin"];
            if (string.IsNullOrEmpty(origin)) return;
            string allowed = ConfigurationManager.AppSettings["Lamwire.AllowedOrigins"] ?? "";
            foreach (string o in allowed.Split(new[] { ',', ' ' }, StringSplitOptions.RemoveEmptyEntries))
            {
                if (string.Equals(o, origin, StringComparison.OrdinalIgnoreCase))
                {
                    ctx.Response.AppendHeader("Access-Control-Allow-Origin", origin);
                    ctx.Response.AppendHeader("Vary", "Origin");
                    ctx.Response.AppendHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
                    ctx.Response.AppendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
                    ctx.Response.AppendHeader("Access-Control-Max-Age", "600");
                    return;
                }
            }
        }

        static string BearerToken(HttpContext ctx)
        {
            string h = ctx.Request.Headers["Authorization"];
            if (h == null || !h.StartsWith("Bearer ", StringComparison.Ordinal)) return null;
            string t = h.Substring(7).Trim();
            return t.Length >= 20 && t.Length <= 100 ? t : null;
        }

        static string ClientIp(HttpContext ctx)
        {
            string ip = ctx.Request.Headers["CF-Connecting-IP"];
            if (string.IsNullOrEmpty(ip)) ip = ctx.Request.UserHostAddress ?? "";
            return ip.Length > 64 ? ip.Substring(0, 64) : ip;
        }

        static string UserName(Dictionary<string, object> b)
        {
            string u = b.ContainsKey("username") ? b["username"] as string : null;
            if (u == null || !UserRx.IsMatch(u)) throw new ApiException(400, "bad_username");
            return u;
        }

        static int Iter(Dictionary<string, object> b)
        {
            int i;
            try { i = Convert.ToInt32(b["iter"]); } catch { throw new ApiException(400, "bad_iter"); }
            if (i < MinClientIterations || i > MaxClientIterations) throw new ApiException(400, "bad_iter");
            return i;
        }

        static string Str(Dictionary<string, object> b, string key, int min, int max)
        {
            string s = b.ContainsKey(key) ? b[key] as string : null;
            if (s == null || s.Length < min || s.Length > max) throw new ApiException(400, "bad_" + key);
            return s;
        }

        // Base64 field whose decoded length is within [minBytes, maxBytes]
        static string B64(Dictionary<string, object> b, string key, int minBytes, int maxBytes)
        {
            string s = Str(b, key, 4, maxBytes * 2);
            byte[] raw;
            try { raw = Convert.FromBase64String(s); } catch { throw new ApiException(400, "bad_" + key); }
            if (raw.Length < minBytes || raw.Length > maxBytes) throw new ApiException(400, "bad_" + key);
            return s;
        }

        static bool IsBase64(string s)
        {
            if (s.Length % 4 != 0) return false;
            foreach (char ch in s)
            {
                if (!((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '+' || ch == '/' || ch == '=')) return false;
            }
            return true;
        }

        static byte[] Pbkdf2(byte[] secret, byte[] salt)
        {
            using (Rfc2898DeriveBytes kdf = new Rfc2898DeriveBytes(secret, salt, ServerIterations, HashAlgorithmName.SHA256))
                return kdf.GetBytes(32);
        }

        static byte[] Hmac(byte[] key, string msg)
        {
            using (HMACSHA256 h = new HMACSHA256(key)) return h.ComputeHash(Encoding.UTF8.GetBytes(msg));
        }

        static byte[] Rand(int n)
        {
            byte[] b = new byte[n];
            using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(b);
            return b;
        }

        static byte[] Slice(byte[] b, int n) { byte[] r = new byte[n]; Array.Copy(b, r, n); return r; }

        static bool FixedEquals(byte[] a, byte[] b)
        {
            if (a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        static string Sha256Hex(string s)
        {
            using (SHA256 h = SHA256.Create())
            {
                byte[] d = h.ComputeHash(Encoding.UTF8.GetBytes(s ?? ""));
                StringBuilder sb = new StringBuilder(64);
                foreach (byte x in d) sb.Append(x.ToString("x2"));
                return sb.ToString();
            }
        }

        static string B64Url(byte[] b) { return Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_'); }
    }
}
