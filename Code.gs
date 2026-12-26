/**
 * ============================================================================
 * THE PALMETTO COMPASS — UNIFIED APPS SCRIPT BACKEND WITH DRIVE FILE UPLOAD
 * ============================================================================
 * Property: The Palmetto Hotel | 194 East Bay Street, Charleston, SC
 * Target Spreadsheet ID: 1mKqYU1DX3AY5pdCm7oO6qXDVevF3mPLME5zMraC-0qk
 * Target Media Folder ID: 1lTzst8yUhWUygqpfvo-qNWJNuYsmR_NkxpyopAlueazTSrZgMF7hwLizw7rzf20vC_8u0hvf
 * Live Map: https://palmetto-compass.palmettohotelcharleston.workers.dev/
 * ============================================================================
 */

const CONFIG = {
  SPREADSHEET_ID: '1mKqYU1DX3AY5pdCm7oO6qXDVevF3mPLME5zMraC-0qk',
  EVENTS_SPREADSHEET_ID: '1S-k9hNJMkusyw0WF81AvKDE1inbiaDe6foEdM0zdQdU',
  KEYS_SHEET: 'Keys to Charleston Partners',
  STAFF_SHEET: 'Staff Subs',
  GUEST_SHEET: 'Guest Subs',
  PARTNER_SHEET: 'Partner Subs',
  MEDIA_FOLDER_ID: '1lTzst8yUhWUygqpfvo-qNWJNuYsmR_NkxpyopAlueazTSrZgMF7hwLizw7rzf20vC_8u0hvf',
  HOTEL_ADDRESS: '194 East Bay Street, Charleston, SC 29401',
  NOTIFICATION_EMAIL: 'anthony.collito@palmettohotelcharleston.com',
  TIGER_LILY_EMAIL: 'orders@tigerlilyflorist.com',
  LOWCOUNTRY_STROLLS_EMAIL: 'tours@lowcountrystrolls.com'
};

/**
 * Run this function once manually in the Apps Script editor to authorize Drive, Sheets, and Maps
 */
function authorizeServices() {
  SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  DriveApp.getFolderById(CONFIG.MEDIA_FOLDER_ID);
  Maps.newGeocoder().geocode('Charleston, SC');
  Logger.log('All services successfully authorized!');
}

/**
 * Run this function in the editor to test writing Tommy Condon's directly to the sheet
 */
function testSubmission() {
  const testData = {
    name: 'Anthony Collito (Test)',
    placeName: "Tommy Condon's Irish Pub",
    address: '160 Church St, Charleston, SC 29401',
    category: 'Historic Pubs & Neighborhood Bars',
    tip: 'Authentic Irish pub with live Celtic music and great shepherd pie.',
    latitude: 32.77926,
    longitude: -79.92882,
    neighborhood: 'French Quarter',
    proximity: 'Immediate Walk (< 5–10 minutes)'
  };
  const result = submitGuestRecommendation(testData);
  Logger.log('Test Submission Result: ' + JSON.stringify(result));
}

/**
 * Serves either the Guest Form (default) or Staff Form (?view=staff)
 */
function doGet(e) {
  // 1. Handle 1-Click Partner Confirmation Actions (e.g. Tiger Lily Florist)
  if (e && e.parameter && e.parameter.action) {
    const action = e.parameter.action;
    const orderId = e.parameter.orderId || e.parameter.id || 'N/A';
    const reason = e.parameter.reason || '';

    const partner = (e.parameter.partner || (e.parameter.type === 'tour' ? 'strolls' : 'tigerlily')).toLowerCase();
    const partnerName = partner.includes('stroll') ? 'Lowcountry Strolls' : 'Tiger Lily Florist';
    const partnerType = partner.includes('stroll') ? 'Walking Tour Booking' : 'Floral Order';

    if (action === 'accept') {
      logPartnerAction(orderId, partnerName, 'ACCEPTED', '');
      MailApp.sendEmail({
        to: `${CONFIG.NOTIFICATION_EMAIL}, Concierge@palmettohotelcharleston.com`,
        subject: `[CONFIRMED] ${partnerName} #${orderId}`,
        htmlBody: `
          <div style="font-family: 'Plus Jakarta Sans', -apple-system, sans-serif; padding: 20px; color: #2D3A2E;">
            <h2 style="color: #2E7D32; margin-top:0;">✓ ${partnerName} Confirmed</h2>
            <p><strong>${partnerName}</strong> has <strong>ACCEPTED</strong> ${partnerType} <strong>#${orderId}</strong> via one-click email confirmation.</p>
            <p>The concierge and front desk have been notified automatically.</p>
          </div>
        `
      });
      return HtmlService.createHtmlOutput(`
        <!DOCTYPE html>
        <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Order Confirmed &bull; The Palmetto Hotel</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; text-align: center; padding: 50px 20px; background: #FAF8F5; color: #232A25; }
            .card { background: #FFFFFF; padding: 36px 28px; border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.08); max-width: 440px; margin: 0 auto; border-top: 5px solid #3E4D3F; }
            .icon { font-size: 48px; color: #2E7D32; margin-bottom: 12px; }
            h2 { color: #3E4D3F; margin: 0 0 10px 0; font-size: 24px; }
            p { color: #5F6962; font-size: 15px; line-height: 1.5; margin: 6px 0; }
            .order-tag { background: #FAF3DE; color: #8C6B1B; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 14px; display: inline-block; margin: 10px 0; }
            .footer-note { font-size: 12px; color: #848D86; margin-top: 24px; border-top: 1px solid #ECE8E0; padding-top: 14px; }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="icon">✓</div>
            <h2>Booking Confirmed!</h2>
            <div class="order-tag">Request #${orderId}</div>
            <p>Thank you, ${partnerName} team! You have successfully <strong>accepted</strong> this ${partnerType.toLowerCase()}.</p>
            <p>The Palmetto Hotel concierge and front desk have been notified automatically.</p>
            <div class="footer-note">The Palmetto Hotel Concierge &bull; 194 East Bay Street &bull; (843) 823-3604</div>
          </div>
        </body>
        </html>
      `).setTitle("Order Confirmed — The Palmetto Hotel");
    }

    if (action === 'decline_form') {
      const webAppUrl = ScriptApp.getService().getUrl();
      const placeholderText = partner.includes('stroll') 
        ? 'e.g. Tour time fully booked, guide unavailable on requested date, bad weather forecasted...'
        : 'e.g. Specific bloom out of season, delivery window unavailable, sold out for date...';

      return HtmlService.createHtmlOutput(`
        <!DOCTYPE html>
        <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Decline Request &bull; The Palmetto Hotel</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 40px 20px; background: #FAF8F5; color: #232A25; }
            .card { background: #FFFFFF; padding: 32px 26px; border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.08); max-width: 480px; margin: 0 auto; border-top: 5px solid #C62828; }
            h2 { color: #C62828; margin: 0 0 8px 0; font-size: 22px; }
            p { color: #5F6962; font-size: 14px; line-height: 1.5; margin-bottom: 16px; }
            .order-tag {
