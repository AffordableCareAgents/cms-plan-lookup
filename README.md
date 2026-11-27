# 2027 Medicare Plan Lookup (CMS data)

Affordable Care Agents' broker portal for finding every 2027 Medicare Advantage and Part D plan offered in a ZIP code, state or county.

- **Source:** CMS Medicare Advantage and Part D Landscape files (https://www.cms.gov/medicare/coverage/prescription-drug-coverage). ZIP-to-county matching uses U.S. Census Bureau 2020 ZCTA-to-county relationship files.
- **Updates:** a GitHub Actions workflow (`.github/workflows/monthly-update.yml`) runs on the 1st of each month. It checks CMS for a newer CY2027 landscape release, rebuilds `site/data/` when one appears, and stamps the "last checked" date every run. You can also run it manually from the Actions tab.
- **Hosting:** GitHub Pages serves the `site/` folder. It's embedded on affordablecareagents.com.

For reference only. Confirm plan details on Medicare.gov or with the carrier. Commission information isn't included.
