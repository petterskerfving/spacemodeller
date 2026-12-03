# OFML specifications (external reference)

> **Not Space Modeller documentation.** These are third-party specifications for
> OFML, the standardised data description format of the office furniture industry.
> Owned by EasternGraphics GmbH and the IBA (Industrieverband Büro und Arbeitswelt).
> Kept here only as study material for our own information model and rules.

## Why it's here

OFML is one of the few open, published specifications for describing
configurable products that are placed in a space with rules about what is valid.
It's useful to compare against our model of entities, components, behaviours
and commands. Look especially at how it separates geometry, properties
(choice lists and constraints), commercial data and planning rules.

## Getting the PDFs

The PDFs are **not committed** (third-party copyrighted material; see `.gitignore`).
To fetch them into `pdf/`:

```sh
./docs/external-reference/ofml/fetch.sh
```

Official source: the EasternGraphics Download Center,
https://download-center.pcon-solutions.com, category *OFML Specifications*.
Check there for newer versions than the ones listed below.

## Documents

| File | Spec | Why it matters to us |
| --- | --- | --- |
| `ofml_20r3_en.pdf` | OFML 2.0, 3rd revised edition: core object model and language | Base types, interfaces, rule reasons |
| `property_interface_2.9_en.pdf` | The OFML Interface *Property* 2.9 | Properties, choice lists, valid values |
| `MT_1.18.0_en.pdf` | MT: OFML metatypes | Data types and table formats |
| `ocd_4.3_en.pdf` | OCD 4.3: OFML Commercial Data (Part IV) | Articles, variants, relational knowledge |
| `xocd_4.3.2-EN.pdf` | XOCD 4.3.2: Extended OFML Commercial Data | Extensions to OCD |
| `AppNote_OAP_DataCreation_EN.pdf` | OAP: OFML Aided Planning, data creation | How planning rules are authored |
| `AN-2006-01_Control_Data_Tables-EN.pdf` | Application note: control data tables | Insertion and attachment points |
| `omats_2.2_en.pdf` | OMATS 2.2: OFML compatible materials | Materials (lower priority) |
| `dsr-3.6_en.pdf` | DSR 3.6: data structure registration | How data series are packaged (lower priority) |
| `AN-2023-01_OFML_Support_in_pCon_Applications.pdf` | Application note: supported OFML versions | Which version is current |
| `oex-global_3.0.1_en.pdf` | OEX (Part VII): business data exchange | Ordering XML (out of scope, for context only) |
