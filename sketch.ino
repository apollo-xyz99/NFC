// ESP32 + Grove NFC (PN532, I2C) -> Supabase
// สแกนบัตรใน Velxio / บอร์ดจริง แล้วข้อมูลจะเด้งขึ้นหน้าจอเว็บทันทีผ่าน Realtime
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <PN532/PN532_I2C/PN532_I2C.h>
#include <PN532/PN532/PN532.h>
#include <NfcAdapter.h>

// Velxio / Wokwi: ใช้ "Wokwi-GUEST" รหัสผ่านว่าง   |   บอร์ดจริง: ใส่ชื่อและรหัส WiFi ของคุณ
const char* WIFI_SSID = "Wokwi-GUEST";
const char* WIFI_PASS = "";
const char* SB_URL    = "https://fruuxilgwnoamuulvxwm.supabase.co";
const char* SB_KEY    = "sb_publishable_tdn9wcZGuSquA9zjYOjGzQ_8SMRkmTY";   // sb_publishable_...

PN532_I2C pn532i2c(Wire);
NfcAdapter nfc(pn532i2c);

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
  return body;
}

void sendScan(String uid) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("✘ WiFi หลุด กำลังเชื่อมต่อใหม่...");
    connectWiFi();
    if (WiFi.status() != WL_CONNECTED) return;
  }

  int code = -1;
  String body = "";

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
    code = http.POST(payload);
    body = http.getString();
    http.end();

    if (code > 0) break;
    if (attempt < 2) {
      Serial.println("ℹ ลองเชื่อมต่อเซิร์ฟเวอร์ใหม่อีกครั้ง...");
      delay(1500);
    }
  }

  Serial.print("HTTP ");
  Serial.print(code);
  Serial.print(" -> ");
  if (code == 200) {
    Serial.println(parseResponse(body));
  } else if (code < 0) {
    Serial.println("✘ ต่อเซิร์ฟเวอร์ไม่ได้ (เน็ตมือถือหรือตัวจำลอง Open IoT Gateway ขัดข้อง)");
  } else {
    Serial.println(body);
  }
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  nfc.begin();
  if (connectWiFi()) {
    testSupabase();
  }
  Serial.println("พร้อมสแกนบัตร NFC (ข้อมูลจะเด้งบนหน้าเว็บทันที)");
}

void loop() {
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
