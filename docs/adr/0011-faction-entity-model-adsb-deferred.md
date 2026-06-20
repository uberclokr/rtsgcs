# Faction/commandable in the entity model from day one; ADS-B integration deferred

Every unit carries `faction` and `commandable` attributes from the start, so selection and
rendering already understand "selectable but not orderable." The MVP renders only own-faction
units; the ADS-B air-traffic feed (provider, polling, alt-datum reconciliation, fast-contact
rendering) is its own later milestone. The cheap data-model seam now prevents a later rewrite of the
selection model — which is the MVP's headline feature — when other-faction contacts arrive.
