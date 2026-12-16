# NEW SUN STONE — AI Catalog & Export Studio

A mobile-first multilingual stone catalog and export workspace for NEW SUN STONE.

## Catalog and photo workflow
- Premium editorial catalog with cover, product pages and contact back cover
- Four visual themes: Persian Sand, Terracotta, Ivory and Olive
- Two layouts: one product per page or two products per collection page
- Print-ready A4 PDF and standalone HTML catalog export
- Full-frame product and gallery photos: proportional display with `object-fit: contain`; no intentional image cropping
- Product library supports a main image plus up to five additional gallery images
- Stone data: type, origin, finish, color, thickness, dimensions, capacity, stock and optional price

## AI tools
- Product descriptions, translation, buyer emails, SEO copy and technical-sheet drafts
- Export marketing content for websites, Instagram, WhatsApp, LinkedIn and trade fairs
- Groq vision analysis for up to three supplied product photos
- Visual review of visible color, veins, pattern, finish impression, framing, light and composition
- Product listing copy based on user-supplied data and visual observations
- Photo retake recommendations and side-by-side visual photo comparison
- Catalog structure and art-direction suggestions

**Image-analysis boundary:** Photos can support visible-appearance descriptions only. They cannot prove geological identity, quarry origin, authenticity, mineral composition, durability, grade, test results or certification.

## Other workspace features
- Customer CRM with country, contact details, sales stage and follow-up date
- Inventory control with low-stock thresholds and CSV export
- Quotation builder with totals, currencies and print output
- JSON backup and restore, including customers
- Persian, English, Arabic, Turkish, Russian, Chinese, German and French UI
- PWA/offline app shell; AI vision and writing require internet

## Deploy on Render
- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Health check: `/healthz`
- Required secret: `GROQ_API_KEY`
- Optional text model: `GROQ_MODEL` (defaults to `openai/gpt-oss-20b`)
- Optional vision model: `GROQ_VISION_MODEL` (defaults to `qwen/qwen3.8-27b`)

The API key is stored on the server, never in the browser app.

## Storage
Product records, photos and customer details are currently stored in the user's browser profile. Use Backup to export a JSON copy before changing or clearing browser data. Large photo galleries can use browser storage quickly, so keep originals safely outside the app too.

AI-generated commercial copy must be reviewed before sending to a buyer, especially technical specifications, quarry origin, stock, price, capacity, certifications and shipping terms.

## Contact
- Email: mahdimokhtari39161@gmail.com
- Phone / WhatsApp: +989134445841
