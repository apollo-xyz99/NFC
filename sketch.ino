// ESP32 + Grove NFC (PN532, I2C) -> Supabase
// สแกนบัตรใน Velxio / บอร์ดจริง แล้วข้อมูลจะเด้งขึ้นหน้าจอเว็บทันทีผ่าน Realtime
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <LittleFS.h>
#include <PN532/PN532_I2C/PN532_I2C.h>
#include <PN532/PN532/PN532.h>
#include <NfcAdapter.h>

// Velxio / Wokwi: ใช้ "Wokwi-GUEST" รหัสผ่านว่าง   |   บอร์ดจริง: ใส่ชื่อและรหัส WiFi ของคุณ
const char* WIFI_SSID = "Wokwi-GUEST";
const char* WIFI_PASS = "";
const char* SB_URL       = "https://fruuxilgwnoamuulvxwm.supabase.co";
const char* SB_KEY       = "sb_publishable_tdn9wcZGuSquA9zjYOjGzQ_8SMRkmTY";   // sb_publishable_...

// แผน 2 & สำรองอัตโนมัติ (Local PC SQLite Server บนคอมโรงเรียน)
// ใส่ IP เครื่องคอมที่รัน `npm run local` (พอร์ต 3001) เช่น "http://192.168.1.100:3001" หรือปล่อยว่าง "" ถ้ายังไม่ใช้
const char* LOCAL_PC_URL = "";
const bool  USE_LOCAL_ONLY = false; // เปลี่ยนเป็น true หากต้องการใช้แผน 2 (ยิงเข้าคอมตรงอย่างเดียวไม่ง้อ Supabase)

PN532_I2C pn532i2c(Wire);
NfcAdapter nfc(pn532i2c);

const char* OFFLINE_QUEUE_FILE = "/offline_queue.txt";
const int MAX_OFFLINE_ITEMS = 500;
bool fsReady = false;
unsigned long lastFlushAttempt = 0;

void enqueueOffline(const String& uid) {
  if (!fsReady) return;
  int lines = 0;
  if (LittleFS.exists(OFFLINE_QUEUE_FILE)) {
    File r = LittleFS.open(OFFLINE_QUEUE_FILE, "r");
    while (r && r.available()) {
      r.readStringUntil('\n');
      lines++;
    }
    if (r) r.close();
  }
  if (lines >= MAX_OFFLINE_ITEMS) {
    Serial.println("⚠ คิวออฟไลน์เต็ม (500 รายการ) ข้ามการบันทึกชั่วคราว");
    return;
  }
  File f = LittleFS.open(OFFLINE_QUEUE_FILE, "a");
  if (f) {
    f.println(uid);
    f.close();
    Serial.print("💾 บันทึกลงคิวออฟไลน์ (LittleFS) แล้ว: ");
    Serial.print(uid);
    Serial.print(" (รอส่ง ");
    Serial.print(lines + 1);
    Serial.println(" รายการ)");
  }
}

bool connectWiFi() {
  WiFi.mode(WIFI_STA);
  // ตั้งค่า DNS สาธารณะ (Google 8.8.8.8 และ Cloudflare 1.1.1.1) ป้องกันปัญหา Open IoT Gateway บนมือถือ lookup DNS ไม่เจอ
  IPAddress primaryDNS(8, 8, 8, 8);
  IPAddress secondaryDNS(1, 1, 1, 1);
  WiFi.config(INADDR_NONE, INADDR_NONE, INADDR_NONE, primaryDNS, secondaryDNS);

  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("เชื่อมต่อ WiFi");
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
    delay(500);
    Serial.print(".");
  }
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("\n✘ WiFi เชื่อมต่อไม่สำเร็จ");
    return false;
  }
  Serial.print("\n✔ WiFi เชื่อมต่อแล้ว IP: ");
  Serial.println(WiFi.localIP());

  // รอให้ Gateway / เน็ตเสมือนเริ่มเส้นทางเครือข่ายให้พร้อมก่อนยิง request
  delay(2000);
  return true;
}

void testSupabase() {
  int code = -1;
  for (int attempt = 1; attempt <= 2; attempt++) {
    WiFiClientSecure client;
    client.setInsecure();
    client.setTimeout(10000);
    HTTPClient http;
    http.begin(client, String(SB_URL) + "/rest/v1/students?select=id&limit=1");
    http.addHeader("apikey", SB_KEY);
    http.setTimeout(10000);

    code = http.GET();
    if (code > 0) {
      Serial.print("ทดสอบ Supabase: HTTP ");
      Serial.println(code);
      if (code == 200) {
        Serial.println("✔ เชื่อมต่อ Supabase ได้ และคีย์ถูกต้อง");
      } else if (code == 401 || code == 403) {
        Serial.println("✘ คีย์ไม่ถูกต้องหรือไม่มีสิทธิ์ (ตรวจ Publishable Key)");
      } else if (code == 404) {
        Serial.println("✘ ไม่พบตาราง (ยังไม่ได้รัน schema.sql หรือ URL ผิด)");
      } else {
        Serial.println(http.getString());
      }
      http.end();
      return;
    }
    http.end();
    if (attempt < 2) {
      delay(1500);
    }
  }

  Serial.print("ทดสอบ Supabase: HTTP ");
  Serial.println(code);
  Serial.println("✘ ต่อเซิร์ฟเวอร์ไม่ได้ (เน็ตหรือตัวจำลองไม่รองรับ HTTPS)");
}

String parseResponse(const String& body) {
  if (body.indexOf("\"in\"") >= 0)             return "✔ เช็คชื่อเข้าสำเร็จ (รอบเช้า 05:00-07:50) -> ข้อมูลเด้งขึ้นหน้าเว็บแล้ว!";
  if (body.indexOf("\"out\"") >= 0)            return "✔ เช็คชื่อออกสำเร็จ (รอบบ่าย 12:00-19:00) -> ข้อมูลเด้งขึ้นหน้าเว็บแล้ว!";
  if (body.indexOf("\"already_in\"") >= 0)     return "ℹ เช็คชื่อเข้าเรียนแล้วในวันนี้";
  if (body.indexOf("\"already_out\"") >= 0)    return "ℹ เช็คชื่อออกไปแล้ว (ครบแล้ววันนี้)";
  if (body.indexOf("\"unknown\"") >= 0)        return "✘ ไม่พบบัตรนี้ในระบบ (ถูกส่งไปที่หน้าแอดมินเพื่อผูกบัตร)";
  if (body.indexOf("\"invalid_time\"") >= 0)   return "✘ อยู่นอกช่วงเวลาสแกน (เข้า: 05:00-07:50 / ออก: 12:00-19:00) เวลาอื่นไม่นับ";
  if (body.indexOf("\"no_morning_in\"") >= 0)  return "✘ ไม่สามารถสแกนออกได้: เช้าไม่ได้มาสแกนเข้า (ถ้าเช้าไม่มา เย็นจะไม่เช็ค)";
  if (body.indexOf("\"saturday\"") >= 0)       return "✘ วันนี้เป็นวันเสาร์ (วันหยุดสถานศึกษา) ไม่อนุญาตให้สแกนเช็คชื่อ";
  if (body.indexOf("\"sunday\"") >= 0)         return "✘ วันนี้เป็นวันอาทิตย์ (วันหยุดสถานศึกษา) ไม่อนุญาตให้สแกนเช็คชื่อ";
  if (body.indexOf("\"weekend\"") >= 0)        return "✘ วันหยุดสุดสัปดาห์ ไม่อนุญาตให้สแกนเช็คชื่อ";
  if (body.indexOf("\"holiday\"") >= 0)        return "✘ วันหยุดนักขัตฤกษ์ ไม่อนุญาตให้สแกนเช็คชื่อ";
  return body;
}

bool postScanLocalPc(const String& uid, bool queueForCloud, int& outCode, String& outBody) {
  outCode = -1;
  outBody = "";
  if (strlen(LOCAL_PC_URL) == 0) return false;
  WiFiClient client;
  HTTPClient http;
  http.begin(client, String(LOCAL_PC_URL) + "/rest/v1/rpc/record_scan");
  http.addHeader("Content-Type", "application/json");
  if (queueForCloud) http.addHeader("x-queue-sync", "1");
  http.setTimeout(5000);
  String payload = "{\"p_uid\":\"" + uid + "\"}";
  outCode = http.POST(payload);
  outBody = http.getString();
  http.end();
  return outCode == 200;
}

bool postScanHttp(const String& uid, int& outCode, String& outBody) {
  outCode = -1;
  outBody = "";
  if (USE_LOCAL_ONLY) {
    return postScanLocalPc(uid, false, outCode, outBody);
  }
  for (int attempt = 1; attempt <= 2; attempt++) {
    WiFiClientSecure client;
    client.setInsecure(); // ข้าม SSL cert check สำหรับทดสอบ
    client.setTimeout(10000);
    HTTPClient http;
    http.begin(client, String(SB_URL) + "/rest/v1/rpc/record_scan");
    http.addHeader("Content-Type", "application/json");
    http.addHeader("apikey", SB_KEY);
    http.setTimeout(10000);

    String payload = "{\"p_uid\":\"" + uid + "\"}";
    outCode = http.POST(payload);
    outBody = http.getString();
    http.end();

    if (outCode > 0) return true;
    if (attempt < 2) delay(1000);
  }
  // Hybrid Fallback: เน็ตออกข้างนอกล่ม ➔ ลองส่งเข้า Local PC Server ในวง LAN แทน (พร้อมสั่งรอซิงค์ขึ้น Supabase)
  if (strlen(LOCAL_PC_URL) > 0) {
    Serial.println("⚠ Supabase ไม่ตอบสนอง ➔ กำลังส่งสำรองเข้า Local PC SQLite ทางวง LAN...");
    if (postScanLocalPc(uid, true, outCode, outBody)) {
      Serial.println("✔ บันทึกลง Local PC Server สำเร็จ (คอมจะซิงค์ขึ้น Supabase อัตโนมัติ)");
      return true;
    }
  }
  return false;
}

void flushOfflineQueue() {
  if (!fsReady || WiFi.status() != WL_CONNECTED || !LittleFS.exists(OFFLINE_QUEUE_FILE)) return;
  File r = LittleFS.open(OFFLINE_QUEUE_FILE, "r");
  if (!r || r.size() == 0) { if (r) r.close(); return; }

  Serial.println("🔄 พบคิวสแกนออฟไลน์ กำลังส่งซิงค์ขึ้น Supabase...");
  String remaining = "";
  int sent = 0;
  bool networkFailed = false;

  while (r.available()) {
    String uid = r.readStringUntil('\n');
    uid.trim();
    if (uid.length() == 0) continue;

    if (networkFailed) {
      remaining += uid + "\n";
      continue;
    }

    int code = -1;
    String body = "";
    if (postScanHttp(uid, code, body)) {
      sent++;
      Serial.println("  ✔ ซิงค์ย้อนหลัง " + uid + " -> " + parseResponse(body));
    } else {
      networkFailed = true;
      remaining += uid + "\n";
    }
  }
  r.close();

  if (remaining.length() == 0) {
    LittleFS.remove(OFFLINE_QUEUE_FILE);
    Serial.printf("✔ ซิงค์คิวออฟไลน์ครบทั้งหมด (%d รายการ)\n", sent);
  } else {
    File w = LittleFS.open(OFFLINE_QUEUE_FILE, "w");
    if (w) { w.print(remaining); w.close(); }
    Serial.printf("⚠ ซิงค์ได้ %d รายการ ที่เหลือเก็บไว้ส่งรอบถัดไป\n", sent);
  }
}

void sendScan(String uid) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("✘ WiFi หลุด — เก็บลงคิวออฟไลน์และลองเชื่อมต่อใหม่...");
    enqueueOffline(uid);
    connectWiFi();
    if (WiFi.status() == WL_CONNECTED) flushOfflineQueue();
    return;
  }

  int code = -1;
  String body = "";
  bool ok = postScanHttp(uid, code, body);

  Serial.print("HTTP ");
  Serial.print(code);
  Serial.print(" -> ");
  if (ok && code == 200) {
    Serial.println(parseResponse(body));
    flushOfflineQueue();
  } else if (!ok || code < 0) {
    Serial.println("✘ ต่อเซิร์ฟเวอร์ไม่ได้ — บันทึกลงคิวออฟไลน์อัตโนมัติ");
    enqueueOffline(uid);
  } else {
    Serial.println(body);
  }
}

void setup() {
  Serial.begin(115200);
  fsReady = LittleFS.begin(true);
  Serial.println(fsReady ? "✔ LittleFS Offline Queue พร้อมทำงาน" : "⚠ LittleFS ไม่พร้อมใช้งาน");
  Wire.begin(21, 22);
  nfc.begin();
  if (connectWiFi()) {
    testSupabase();
    flushOfflineQueue();
  }
  Serial.println("พร้อมสแกนบัตร NFC (ข้อมูลจะเด้งบนหน้าเว็บทันที)");
}

void loop() {
  // ลองซิงค์คิวออฟไลน์อัตโนมัติทุก 30 วินาที
  if (millis() - lastFlushAttempt > 30000) {
    lastFlushAttempt = millis();
    if (WiFi.status() != WL_CONNECTED) connectWiFi();
    flushOfflineQueue();
  }

  if (!nfc.tagPresent()) {
    delay(300);
    return;
  }

  NfcTag tag = nfc.read();
  String uid = tag.getUidString();
  uid.toUpperCase();

  Serial.println("\n--------------------------------");
  Serial.println("UID: " + uid);
  sendScan(uid);
  Serial.println("--------------------------------");

  delay(2000); // กันแตะซ้ำรัวๆ
}
