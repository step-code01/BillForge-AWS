const HEADER =
  "invoice_number,issue_date,due_date,seller_name,seller_gstin,buyer_name,buyer_email,buyer_gstin,buyer_address,item_description,hsn_sac,quantity,unit_price,tax_type,gst_rate";

export const SAMPLE_15_CSV = `${HEADER}
BF-2026-001,2026-11-26,2026-12-10,Saturnalia Tech Fest Committee,03AABCS1429B1ZS,CloudNova Solutions Pvt Ltd,finance@cloudnova.in,03AAACC4175D1Z5,Plot 14 IT Park Mohali Punjab,Title Sponsorship Package - Gold Tier,998361,1,50000.00,INTRA,18
BF-2026-002,2026-11-26,2026-12-10,Saturnalia Tech Fest Committee,03AABCS1429B1ZS,Aarav Sharma,aarav.sharma@example.com,UNREGISTERED,Hostel J Room 214 Patiala Punjab,Hackathon Team Registration Pass (4 Members),999293,2,1200.00,INTRA,18
BF-2026-003,2026-11-26,2026-12-10,Saturnalia Tech Fest Committee,03AABCS1429B1ZS,Apex Robotics Lab,accounts@apexrobotics.co.in,07AAACA9211F1Z2,Okhla Phase III New Delhi,Workshop Exhibition Booth (3 Days),998596,1,18000.00,INTER,18
BF-2026-004,2026-11-26,2026-12-10,Aarohan Design Studio,27AADCA7812K1ZP,PixelCraft Retail LLP,billing@pixelcraft.in,27AABCP5541M1Z8,Andheri West Mumbai Maharashtra,Brand Identity & UI Component Kit,998391,1,32000.00,INTRA,18
BF-2026-005,2026-11-26,2026-12-10,Aarohan Design Studio,27AADCA7812K1ZP,Kaveri Organic Foods,ops@kaveriorganics.in,29AABCK2219R1Z1,Indiranagar Bengaluru Karnataka,Packaging Print Templates (12 SKUs),998391,12,1500.00,INTER,12
BF-2026-006,2026-11-26,2026-12-10,Thapar ACM Student Chapter,03AABCT8841L1Z3,Meera Nair,meera.nair@example.com,UNREGISTERED,Sector 17 Chandigarh,Cloud Bootcamp Workshop Pass,999293,1,850.00,INTRA,18
BF-2026-007,2026-11-26,2026-12-10,Thapar ACM Student Chapter,03AABCT8841L1Z3,ByteStream Cloud Inc,ap@bytestream.io,29AABCB9012E1Z9,Koramangala Bengaluru Karnataka,Cloud Workshop Lab Credits Sponsorship,998361,1,25000.00,INTER,18
BF-2026-008,2026-11-26,2026-12-10,Vikramjit Freelance Dev,03AEFPV4419Q1Z7,GreenLeaf Logistics,accounts@greenleaf.in,03AABCG3310N1Z4,Focal Point Ludhiana Punjab,Serverless API Integration Retainer,998314,40,1250.00,INTRA,18
BF-2026-009,2026-11-26,2026-12-10,Vikramjit Freelance Dev,03AEFPV4419Q1Z7,Noida EduTech Pvt Ltd,finance@noidaedutech.in,09AABCN7782P1Z6,Sector 62 Noida Uttar Pradesh,LMS Payment Gateway Microservice,998314,1,42000.00,INTER,18
BF-2026-010,2026-11-26,2026-12-10,Saturnalia Tech Fest Committee,03AABCS1429B1ZS,PrintHub Merchandising,orders@printhub.in,03AABCP1109D1Z2,Model Town Patiala Punjab,Custom Event T-Shirts (Cotton 180GSM),610910,120,280.00,INTRA,5
BF-2026-011,2026-11-26,2026-12-10,Saturnalia Tech Fest Committee,03AABCS1429B1ZS,Rohan Kulkarni,rohan.k@example.com,UNREGISTERED,Kothrud Pune Maharashtra,Pro-Nite Concert VIP Pass,999633,3,1500.00,INTER,18
BF-2026-012,2026-11-26,2026-12-10,NorthStar AV Rentals,03AABCN9912H1Z0,Saturnalia Tech Fest Committee,finance@saturnalia.org,03AABCS1429B1ZS,Thapar Campus Patiala Punjab,Main Auditorium LED Wall & Sound Rig,997329,2,22500.00,INTRA,18
BF-2026-013,2026-11-26,2026-12-10,Aarohan Design Studio,27AADCA7812K1ZP,Zenith FinServe Ltd,payables@zenithfin.in,27AABCZ6651A1Z3,BKC Mumbai Maharashtra,Annual Report Infographics Deck,998391,1,28000.00,INTRA,18
BF-2026-014,2026-11-26,2026-12-10,Vikramjit Freelance Dev,03AEFPV4419Q1Z7,Deccan Coffee Roasters,hello@deccancoffee.in,36AABCD8123M1Z5,Jubilee Hills Hyderabad Telangana,Shopify GST Billing Webhook Plugin,998314,1,19500.00,INTER,18
BF-2026-015,2026-11-26,2026-12-10,Thapar ACM Student Chapter,03AABCT8841L1Z3,Ananya Verma,ananya.v@example.com,UNREGISTERED,Civil Lines Jaipur Rajasthan,Competitive Programming Contest Entry,999293,1,400.00,INTER,18
`;

export function generateSyntheticDemoCsv(count: number): string {
  const sellers = [
    ["Saturnalia Tech Fest Committee", "03AABCS1429B1ZS"],
    ["Thapar ACM Student Chapter", "03AABCT8841L1Z3"],
    ["Aarohan Cloud Consulting", "03AADCA7812K1ZP"],
  ];
  const buyers = [
    ["CloudNova Solutions", "finance@cloudnova.in", "03AAACC4175D1Z5", "Mohali Punjab", "INTRA"],
    ["Apex Robotics Lab", "accounts@apexrobotics.co.in", "07AAACA9211F1Z2", "Okhla New Delhi", "INTER"],
    ["ByteStream Cloud Inc", "ap@bytestream.io", "29AABCB9012E1Z9", "Bengaluru Karnataka", "INTER"],
    ["GreenLeaf Logistics", "billing@greenleaf.in", "03AABCG3310N1Z4", "Ludhiana Punjab", "INTRA"],
    ["Student Delegate Pass", "delegate@example.com", "UNREGISTERED", "Patiala Punjab", "INTRA"],
  ];
  const items = [
    ["Cloud Sponsorship Tier", "998361", 1, 15000, 18],
    ["Workshop Registration Seat", "999293", 2, 750, 18],
    ["Exhibition Stall Booking", "998596", 1, 12000, 18],
    ["Event Merchandise Kit", "610910", 25, 320, 5],
    ["Serverless Architecture Audit", "998314", 8, 1800, 18],
  ];

  const rows = [HEADER];
  for (let i = 1; i <= count; i++) {
    const [sellerName, sellerGstin] = sellers[i % sellers.length];
    const [buyerName, buyerEmail, buyerGstin, buyerAddr, taxType] = buyers[i % buyers.length];
    const [desc, hsn, qty, price, rate] = items[i % items.length];
    const num = `DEMO-2026-${String(i).padStart(3, "0")}`;
    rows.push(
      `${num},2026-11-26,2026-12-10,${sellerName},${sellerGstin},${buyerName} #${i},${buyerEmail},${buyerGstin},${buyerAddr},${desc},${hsn},${qty},${price}.00,${taxType},${rate}`,
    );
  }
  return rows.join("\n") + "\n";
}
