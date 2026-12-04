# Conceptual content model

Project is the primary content entity. The relationships below describe expected editorial needs. Schema, fields, and cardinalities will be decided during backend design.

| Entity | Purpose and relationships |
| --- | --- |
| Project | Portfolio entry for a festival, nightlife event, wedding, corporate event, production collaboration, original BOUPROD experience, or future event type. Holds localized copy, publication status, cover media, and optional event statistics. Supports featuring and configurable order. |
| Category | Classifies the type of event. Track BOUPROD's involvement separately, such as production partner or original producer. |
| Event series | Groups recurring editions. An edition can be represented by a Project linked to the series. Snowy Après shares this infrastructure and has a custom public presentation. Support series history, edition lineups, sponsors, and upcoming edition information where applicable. |
| Media asset | Reusable image, video, logo, or external video reference. Support credits and localized descriptions where relevant. |
| Project media relationship | Associates reusable media with projects for covers and ordered photo or video galleries. |
| Service or capability | Describes BOUPROD offerings in English and French. |
| Partner or sponsor | Represents organizations and logos for use across projects and series. Support client logos and relevant partner or sponsor placement. |
| Testimonial | Stores publishable feedback, including wedding testimonials, with attribution and an optional relevant project association. |
| DJ set | Represents a recorded Boukine set for Music, primarily through YouTube embeds. |
| Inquiry | Stores a private submission and the visitor-selected type. Page context can supply a default. |
| Administrative user | Represents authorized team access tied to authentication and permissions. |

Published public content should support English and French copy and relevant credits, verified achievements, configurable ordering, and reusable visuals. Draft and published states govern public visibility. The storage representation for translations, event statistics, achievements, and lineups remains open.
