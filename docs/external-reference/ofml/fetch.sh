#!/usr/bin/env bash
# Downloads the OFML reference specifications listed in README.md into ./pdf.
# External, third-party material: not Space Modeller documentation.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p pdf
base="https://docs.pcon-solutions.com/ofml-specs"
files=(
  "OFML/ofml_20r3_en.pdf"
  "OFML/property_interface_2.9_en.pdf"
  "MT/MT_1.18.0_en.pdf"
  "OCD/ocd_4.3_en.pdf"
  "XOCD/xocd_4.3.2-EN.pdf"
  "OAP/AppNote_OAP_DataCreation_EN.pdf"
  "application_notes/AN-2006-01_Control_Data_Tables-EN.pdf"
  "OFML/omats_2.2_en.pdf"
  "DSR/dsr-3.6_en.pdf"
  "application_notes/AN-2023-01_OFML_Support_in_pCon_Applications.pdf"
  "OEX/oex-global_3.0.1_en.pdf"
)
for f in "${files[@]}"; do
  out="pdf/$(basename "$f")"
  if [[ -f "$out" ]]; then echo "skip  $out"; continue; fi
  echo "fetch $f"
  curl -fsSL -o "$out" "$base/$f" || echo "FAILED $f (check the Download Center for a newer version)"
done
