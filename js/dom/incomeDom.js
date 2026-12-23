/**
 * Queries and caches DOM element references for all Income tab subpanels and source cards.
 *
 * @returns {Record<string, any>} Income DOM element references.
 */
export function getIncomeDOMElements() {
    return {
        home: {
            incomeCard: {
                container: document.getElementById('orecalc-home-income-card'),
                timeframe: document.getElementById('home-income-timeframe-select'),
                tableContainer: document.querySelector('.income-content'),
                table: {
                    body: document.getElementById('home-income-table-body'),
                    totalRow: {
                        shiny: document.getElementById('home-income-table-total-shiny'),
                        glowy: document.getElementById('home-income-table-total-glowy'),
                        starry: document.getElementById('home-income-table-total-starry'),
                    }
                },
                resources: {
                    leagueIcon: document.getElementById('home-display-league-icon'),
                    leagueRequirement: document.getElementById('home-display-league-requirement'),
                    cwlParticipations: document.getElementById('home-display-cwl-participations'),
                    clanWarIcon: document.getElementById('home-display-clan-icon'),
                    clanWarParticipations: document.getElementById('home-display-clan-war-participations'),
                    raidMedals: document.getElementById('home-display-raid-medals'),
                    eventMedals: document.getElementById('home-display-event-medals'),
                    gems: document.getElementById('home-display-gems'),
                    moneyValue: document.getElementById('home-money-value'),
                    moneySymbol: document.getElementById('home-money-symbol'),
                }
            },
            results: {
                quantity: {
                    shiny: document.getElementById('home-result-quantity-shiny'),
                    glowy: document.getElementById('home-result-quantity-glowy'),
                    starry: document.getElementById('home-result-quantity-starry'),
                },
                time: {
                    shiny: {
                        years: document.getElementById('home-result-time-shiny-years'),
                        months: document.getElementById('home-result-time-shiny-months'),
                        days: document.getElementById('home-result-time-shiny-days'),
                    },
                    glowy: {
                        years: document.getElementById('home-result-time-glowy-years'),
                        months: document.getElementById('home-result-time-glowy-months'),
                        days: document.getElementById('home-result-time-glowy-days'),
                    },
                    starry: {
                        years: document.getElementById('home-result-time-starry-years'),
                        months: document.getElementById('home-result-time-starry-months'),
                        days: document.getElementById('home-result-time-starry-days'),
                    },
                },
                date: {
                    shiny: document.getElementById('home-result-date-shiny'),
                    glowy: document.getElementById('home-result-date-glowy'),
                    starry: document.getElementById('home-result-date-starry'),
                },
            }
        },
        starBonus: {
            thIcon: document.getElementById('inc-star-bonus-th-icon'),
            openMultiplierBtn: document.getElementById('open-star-bonus-multiplier-btn'),
            multiplierModal: document.getElementById('star-bonus-multiplier-modal'),
            closeMultiplierHeaderBtn: document.getElementById('close-star-bonus-multiplier-modal-btn'),
            closeMultiplierFooterBtn: document.getElementById('close-star-bonus-multiplier-footer-btn'),
            frequencyInput: document.getElementById('inc-star-bonus-2x-frequency-input'),
            durationInput: document.getElementById('inc-star-bonus-2x-duration-input'),
            lastEventSelect: document.getElementById('inc-star-bonus-2x-last-event-select'),
            thPlanningSection: document.getElementById('th-planning-section'),
            display: {                daily: {
                    shiny: document.getElementById('inc-star-bonus-shiny-daily-value'),
                    glowy: document.getElementById('inc-star-bonus-glowy-daily-value'),
                    starry: document.getElementById('inc-star-bonus-starry-daily-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-star-bonus-shiny-monthly-value'),
                    glowy: document.getElementById('inc-star-bonus-glowy-monthly-value'),
                    starry: document.getElementById('inc-star-bonus-starry-monthly-value'),
                },
            },
        },
        shopOffers: {
            dropdown: document.getElementById('inc-shop-offers-select'),
            checkboxes: document.getElementById('inc-shop-offers-checkboxes'),
            customCostRow: document.getElementById('inc-shop-offers-custom-cost-row'),
            customCostDropdown: document.getElementById('inc-shop-offers-custom-cost-select'),
            customPanel: document.getElementById('inc-shop-offers-custom-panel'),
            customInputs: {
                shiny: document.getElementById('inc-shop-offers-custom-shiny-input'),
                glowy: document.getElementById('inc-shop-offers-custom-glowy-input'),
                starry: document.getElementById('inc-shop-offers-custom-starry-input'),
            },
            display: {
                eur: document.getElementById('inc-shop-offers-eur-monthly-value'),
                usd: document.getElementById('inc-shop-offers-usd-monthly-value'),
                dynamic: document.getElementById('inc-shop-offers-dynamic-monthly-value'),
                dynamicCurrencySymbol: document.getElementById('inc-shop-offers-dynamic-currency-symbol'),
                shiny: document.getElementById('inc-shop-offers-shiny-monthly-value'),
                glowy: document.getElementById('inc-shop-offers-glowy-monthly-value'),
                starry: document.getElementById('inc-shop-offers-starry-monthly-value'),
            }
        },
        raids: {
            earned: document.getElementById('inc-raid-medals-total-input'),
            remaining: document.getElementById('inc-raid-medals-remaining'),
            offersContainer: document.getElementById('inc-raid-medal-trader-offers'),
            display: {
                weekly: {
                    shiny: document.getElementById('inc-raid-medal-shiny-weekly-value'),
                    glowy: document.getElementById('inc-raid-medal-glowy-weekly-value'),
                    starry: document.getElementById('inc-raid-medal-starry-weekly-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-raid-medal-shiny-monthly-value'),
                    glowy: document.getElementById('inc-raid-medal-glowy-monthly-value'),
                    starry: document.getElementById('inc-raid-medal-starry-monthly-value'),
                }
            }
        },
        gems: {
            offersContainer: document.getElementById('inc-gem-trader-offers'),
            display: {
                weekly: {
                    shiny: document.getElementById('inc-gem-shiny-weekly-value'),
                    glowy: document.getElementById('inc-gem-glowy-weekly-value'),
                    starry: document.getElementById('inc-gem-starry-weekly-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-gem-shiny-monthly-value'),
                    glowy: document.getElementById('inc-gem-glowy-monthly-value'),
                    starry: document.getElementById('inc-gem-starry-monthly-value'),
                },
            },
        },
        eventPass: {
            passToggle: document.getElementById('inc-event-pass-switch'),
            includeEquipment: document.getElementById('inc-event-include-equipment-switch'),
            bonusTrackMedals: document.getElementById('inc-bonus-track-medals-input'),
            purchasedMedals: document.getElementById('inc-event-purchased-medals-input'),
            display: {
                perEvent: {
                    shiny: document.getElementById('inc-event-pass-shiny-per-event-value'),
                    glowy: document.getElementById('inc-event-pass-glowy-per-event-value'),
                    starry: document.getElementById('inc-event-pass-starry-per-event-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-event-pass-shiny-monthly-value'),
                    glowy: document.getElementById('inc-event-pass-glowy-monthly-value'),
                    starry: document.getElementById('inc-event-pass-starry-monthly-value'),
                },
            },
        },
        craftPass: {
            passToggle: document.getElementById('inc-craft-pass-switch'),
            chestsInfoText: document.getElementById('inc-craft-pass-chests-info-text'),
            prelevelInfoText: document.getElementById('inc-craft-pass-prelevel-info-text'),
            scheduleInfoText: document.getElementById('inc-craft-pass-schedule-info-text'),
            display: {
                perEvent: {
                    shiny: document.getElementById('inc-craft-pass-shiny-per-event-value'),
                    glowy: document.getElementById('inc-craft-pass-glowy-per-event-value'),
                    starry: document.getElementById('inc-craft-pass-starry-per-event-value'),
                },
                oreSaved: {
                    shiny: document.getElementById('inc-craft-pass-shiny-ore-saved-value'),
                    glowy: document.getElementById('inc-craft-pass-glowy-ore-saved-value'),
                    starry: document.getElementById('inc-craft-pass-starry-ore-saved-value'),
                },
            },
        },
        eventTrader: {
            offersContainer: document.getElementById('inc-event-trader-offers'),
            total: document.getElementById('inc-event-medals-total-value'),
            remaining: document.getElementById('inc-event-medals-remaining-value'),
            packs: {
                shiny: document.getElementById('inc-event-shiny-packs-input'),
                glowy: document.getElementById('inc-event-glowy-packs-input'),
                starry: document.getElementById('inc-event-starry-packs-input'),
            },
            display: {
                perEvent: {
                    shiny: document.getElementById('inc-event-trader-shiny-per-event-value'),
                    glowy: document.getElementById('inc-event-trader-glowy-per-event-value'),
                    starry: document.getElementById('inc-event-trader-starry-per-event-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-event-trader-shiny-monthly-value'),
                    glowy: document.getElementById('inc-event-trader-glowy-monthly-value'),
                    starry: document.getElementById('inc-event-trader-starry-monthly-value'),
                },
            }
        },
        clanWar: {
            warsPerMonthInput: document.getElementById('inc-clan-war-wars-per-month-input'),
            oresPerAttack: {
                shinyInput: document.getElementById('inc-clan-war-shiny-bonus-input'),
                glowyInput: document.getElementById('inc-clan-war-glowy-bonus-input'),
                starryInput: document.getElementById('inc-clan-war-starry-bonus-input'),
            },
            warResults: {
                winRateInput: document.getElementById('inc-clan-war-win-rate-input'),
                drawRateInput: document.getElementById('inc-clan-war-draw-rate-input'),
                lossRateValue: document.getElementById('inc-clan-war-loss-rate-value'),
            },
            display: {
                perWar: {
                    shiny: document.getElementById('inc-clan-war-shiny-per-war-value'),
                    glowy: document.getElementById('inc-clan-war-glowy-per-war-value'),
                    starry: document.getElementById('inc-clan-war-starry-per-war-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-clan-war-shiny-monthly-value'),
                    glowy: document.getElementById('inc-clan-war-glowy-monthly-value'),
                    starry: document.getElementById('inc-clan-war-starry-monthly-value'),
                }
            }
        },
        cwl: {
            hitsPerSeasonInput: document.getElementById('inc-cwl-hits-per-season-input'),
            oresPerAttack: {
                shinyInput: document.getElementById('inc-cwl-shiny-bonus-input'),
                glowyInput: document.getElementById('inc-cwl-glowy-bonus-input'),
                starryInput: document.getElementById('inc-cwl-starry-bonus-input'),
            },
            warResults: {
                winRateInput: document.getElementById('inc-cwl-win-rate-input'),
                drawRateInput: document.getElementById('inc-cwl-draw-rate-input'),
                lossRateValue: document.getElementById('inc-cwl-loss-rate-value'),
            },
             display: {
                perHit: {
                    shiny: document.getElementById('inc-cwl-shiny-per-hit-value'),
                    glowy: document.getElementById('inc-cwl-glowy-per-hit-value'),
                    starry: document.getElementById('inc-cwl-starry-per-hit-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-cwl-shiny-monthly-value'),
                    glowy: document.getElementById('inc-cwl-glowy-monthly-value'),
                    starry: document.getElementById('inc-cwl-starry-monthly-value'),
                }
            }
        },
        supercellEvents: {
            worldChampionship: document.getElementById('inc-supercell-events-world-championship-switch'),
            display: {
                perEvent: {
                    shiny: document.getElementById('inc-supercell-events-shiny-per-event-value'),
                    glowy: document.getElementById('inc-supercell-events-glowy-per-event-value'),
                    starry: document.getElementById('inc-supercell-events-starry-per-event-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-supercell-events-shiny-monthly-value'),
                    glowy: document.getElementById('inc-supercell-events-glowy-monthly-value'),
                    starry: document.getElementById('inc-supercell-events-starry-monthly-value'),
                }
            }
        },
        prospector: {
            goldPass: document.getElementById('inc-prospector-gold-pass'),
            assistedConversion: document.getElementById('inc-prospector-assisted-conversion'),
            assistedOverlay: document.getElementById('inc-prospector-assisted-overlay'),
            fromOre: document.getElementById('inc-prospector-from-ore'),
            toOre: document.getElementById('inc-prospector-to-ore'),
            fromAmount: document.getElementById('inc-prospector-from-amount'),
            toAmount: document.getElementById('inc-prospector-to-amount'),
            slider: document.getElementById('inc-prospector-slider'),
            display: {
                daily: {
                    shiny: document.getElementById('inc-prospector-shiny-daily-value'),
                    glowy: document.getElementById('inc-prospector-glowy-daily-value'),
                    starry: document.getElementById('inc-prospector-starry-daily-value'),
                },
                monthly: {
                    shiny: document.getElementById('inc-prospector-shiny-monthly-value'),
                    glowy: document.getElementById('inc-prospector-glowy-monthly-value'),
                    starry: document.getElementById('inc-prospector-starry-monthly-value'),
                }
            },
            tip: {
                container: document.getElementById('inc-prospector-tip-container'),
            }
        }
    };
}
