// Advanced plan launch file. Synthetic test fixture, not a real business.
import type { SiteData } from "@/lib/site-data";

export const CLIENT_SITE: SiteData = {
  "business": {
    "name": "Ridgeway Plumbing",
    "logoUrl": "https://example.com/logo.png",
    "niche": "Plumbing and drain service",
    "phone": "(555) 010-0144",
    "hours": []
  },
  "theme": {
    "id": "forge",
    "accent": "#1d4ed8"
  },
  "form": {
    "button": "Get my estimate"
  },
  "services": {
    "items": [
      {
        "title": "Drain cleaning",
        "description": "Clearing kitchen, bath and main drains."
      },
      {
        "title": "Water heaters",
        "description": "Tank and tankless repair and replacement."
      }
    ]
  },
  "about": {
    "body": "A family plumbing shop serving the valley."
  },
  "testimonials": [
    {
      "quote": "Quick and tidy.",
      "name": "Sam R.",
      "role": "Customer"
    }
  ],
  "faq": [
    {
      "q": "Do you clean main lines?",
      "a": "Yes, with a camera inspection."
    }
  ]
};

export const CLIENT_NOTES = {
  "business": "Ridgeway Plumbing",
  "website": "https://ridgeway.example.com/",
  "domain": "",
  "registrar": "",
  "leadEmail": "",
  "businessHours": "Mon to Fri, 8:00 a.m. to 5:00 p.m.",
  "changeRequests": ""
} as const;

export const ADVANCED_BRIEF = {
  "plan": "advanced",
  "questionnaire": {
    "business": {
      "name": "Ridgeway Plumbing",
      "phone": "(555) 010-0144",
      "email": "office@ridgeway.example.com",
      "address": "12 Mill St, Springfield, OR 97477",
      "yearsInBusiness": "Since 1988",
      "licenses": "UNKNOWN",
      "hours": "UNKNOWN"
    },
    "services": [
      "Drain cleaning",
      "Water heaters"
    ],
    "serviceAreas": {
      "primaryCity": "Springfield, OR",
      "cities": [
        "Eugene, OR",
        "Valley region"
      ]
    },
    "differentiators": "Family owned.",
    "offers": "UNKNOWN",
    "reviewsAndTrust": {
      "googleBusinessProfileUrl": "https://g.page/r/example",
      "ratingSummary": "UNKNOWN"
    },
    "brand": {
      "colors": [
        "#1d4ed8",
        "#0f172a"
      ],
      "logoUrl": "https://example.com/logo.png",
      "logoTone": "UNKNOWN"
    },
    "socials": {
      "facebook": "https://www.facebook.com/ridgewayexample/",
      "instagram": "UNKNOWN",
      "linkedin": "UNKNOWN"
    },
    "notes": "Push drain cleaning."
  },
  "googleBusinessProfileUrl": "https://g.page/r/example",
  "socials": {
    "facebook": "https://www.facebook.com/ridgewayexample/",
    "instagram": "UNKNOWN",
    "linkedin": "UNKNOWN"
  },
  "photos": [],
  "oldSiteUrl": "https://ridgeway.example.com/",
  "oldSiteText": "Ridgeway Plumbing. Drains, water heaters. Call (555) 010-0144. Note: braces { } in text."
} as const;
