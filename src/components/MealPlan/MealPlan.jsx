import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../config/supabaseClient.js';
import { getMultiRecipeNutrition } from '../../utils/nutritionHelper.js';
import { batchesFor, sumWeeklyIngredients, roundAmount } from '../../utils/shoppingList.js';
import { getSundayOfCurrentWeek, toLocalDateString, getWeekDaysFromSunday } from '../../utils/weekDates.js';
import { useToast } from '../common/ToastProvider.jsx';
import { useConfirm } from '../common/ConfirmProvider.jsx';
import { reportError } from '../../utils/errorTracking.js';

function MealPlan() {
    // --- 1. Helper Logic for Dates ---
    // in weekDates

    // --- 2. States ---
    const [currentSunday, setCurrentSunday] = useState(getSundayOfCurrentWeek(new Date()));
    const [weekDates, setWeekDates] = useState(getWeekDaysFromSunday(currentSunday));
    const [plan, setPlan] = useState({});
    const [recipes, setRecipes] = useState([]);
    const [shoppingList, setShoppingList] = useState([]);
    const [permanentList, setPermanentList] = useState([]);
    const [dailyNutrition, setDailyNutrition] = useState({});
    const todayStr = toLocalDateString(new Date());
    const [showDailyNutrition, setShowDailyNutrition] = useState(false);
    const [showWeeklyStats, setShowWeeklyStats] = useState(false);
    const [globalPlannedServings, setGlobalPlannedServings] = useState(2);
    const [nutritionalGoals, setNutritionalGoals] = useState(null);
    const { showSuccess, showError } = useToast();
    const confirm = useConfirm();
    const scrollContainerRef = useRef(null);

    // --- 3. Effects ---
    useEffect(() => {
        fetchRecipes();
        fetchUserGoals();
        fetchPermanentList();
    }, []);

    // Recipes are edited in a sibling section that is mounted at the same time as
    // this one, so there is no navigation event to refresh on. Listen to the table
    // instead and pull a fresh list whenever a recipe is added, renamed or deleted.
    useEffect(() => {
        // A unique topic per mount: React StrictMode mounts twice in dev, and the
        // second join would otherwise collide with the first one still closing.
        const channel = supabase
            .channel(`meal-plan-recipes-${Math.random().toString(36).slice(2)}`)
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'recipes' },
                () => fetchRecipes()
            )
            .subscribe();

        // unsubscribe() drops just this topic. removeChannel() would disconnect the
        // whole socket, which kills the join still in flight from the first mount.
        return () => { channel.unsubscribe(); };
    }, []);

    useEffect(() => {
        if (recipes.length > 0) {
            loadSavedPlan();
            fetchPermanentList();
        }
    }, [weekDates, recipes]);

    // On phone widths the day cards scroll horizontally instead of stacking, so
    // land on today instead of Sunday. Re-runs on week navigation too, landing
    // on the first day of whatever week was just switched to.
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container) return;
        const targetDate = weekDates.includes(todayStr) ? todayStr : weekDates[0];
        const card = container.querySelector(`[data-date="${targetDate}"]`);
        if (card) card.scrollIntoView({ inline: 'center', block: 'nearest' });
    }, [weekDates]);

    // The generated review belongs to the week it came from. Drop it on navigation
    // so last week's ingredients don't sit under the new week's plan. Keyed on
    // weekDates alone: the effect above also fires on recipe edits, which would
    // clear a review mid-use.
    useEffect(() => {
        setShoppingList([]);
    }, [weekDates]);

    useEffect(() => {
        async function calculateAllDays() {
            const newDailyTotals = {};
            for (const date of weekDates) {
                const dayData = plan[date];
                if (dayData) {
                    const recipeIds = [dayData.main?.id, dayData.side?.id, dayData.veg?.id].filter(Boolean);
                    const totals = await getMultiRecipeNutrition(recipeIds);
                    newDailyTotals[date] = totals;
                } else {
                    newDailyTotals[date] = { calories: 0, protein: 0, fat: 0, fiber: 0 };
                }
            }
            setDailyNutrition(newDailyTotals);
        }
        calculateAllDays();
    }, [plan, weekDates]);

    // --- 4. Logic Functions ---
    async function fetchRecipes() {
        const { data } = await supabase.from('recipes').select('*');
        if (data) setRecipes(data);
    }

    async function fetchUserGoals() {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const { data } = await supabase
            .from('user_goals')
            .select('*')
            .eq('user_id', user.id)
            .maybeSingle();

        if (data) setNutritionalGoals(data);
    }

    async function loadSavedPlan() {
        const { data: planData, error: loadError } = await supabase
            .from('plan_recipes')
            .select('*')
            .in('day_of_week', weekDates);

        if (loadError) return reportError('Failed to load the saved plan:', loadError);

        if (planData.length > 0 && planData[0].planned_servings) {
            setGlobalPlannedServings(planData[0].planned_servings);
        }

        const loadedPlan = {};
        planData.forEach(row => {
            const day = row.day_of_week;
            const recipe = recipes.find(r => r.id === row.recipe_id);
            if (recipe) {
                if (!loadedPlan[day]) loadedPlan[day] = {};
                loadedPlan[day][row.slot_type] = recipe;
                if (row.slot_type === 'main') loadedPlan[day].mainIsLeftover = row.is_leftover;
            }
        });
        // Browsing to another week re-runs this, so a plain merge would pile every
        // week visited this session into one object. Drop the other weeks first, but
        // keep this week's unsaved days: `recipes` is a dependency of the effect that
        // calls this, and any edit in the sibling recipe panel re-fires it.
        setPlan(prev => {
            const currentWeek = {};
            for (const date of weekDates) {
                if (prev[date]) currentWeek[date] = prev[date];
            }
            return { ...currentWeek, ...loadedPlan };
        });
    }

    function addComponentToDay(day, typeKey, specificType) {
        const filtered = recipes.filter(r => r.type === specificType);
        if (filtered.length > 0) {
            const random = filtered[Math.floor(Math.random() * filtered.length)];
            setPlan(prev => ({
                ...prev,
                [day]: { ...prev[day], [typeKey]: random }
            }));
        }
    }

    // The dropdown counterpart to addComponentToDay's random pick — shared by
    // the main, side and veg selects so choosing one doesn't drop the others.
    function setComponentForDay(day, typeKey, recipeId) {
        const selected = recipes.find(r => r.id === recipeId);
        if (!selected) return;
        setPlan(prev => ({ ...prev, [day]: { ...prev[day], [typeKey]: selected } }));
    }

    function setRandomForDay(day) {
        const mains = recipes.filter(r => r.type === 'main_dish' || r.type === 'full_meal');
        if (mains.length > 0) {
            const random = mains[Math.floor(Math.random() * mains.length)];
            setPlan(prev => ({ ...prev, [day]: { main: random } }));
        }
    }

    // Copies today's main into tomorrow's main slot, flagged so the day card
    // shows it as a leftover instead of a fresh cook and the shopping list
    // doesn't buy it a second time. Only within the loaded week — the last day
    // has no visible "tomorrow" to write into.
    async function useLeftoversForNextDay(day) {
        const idx = weekDates.indexOf(day);
        const nextDay = weekDates[idx + 1];
        const dayPlan = plan[day];
        if (!nextDay || !dayPlan?.main) return;

        if (plan[nextDay]?.main) {
            const confirmed = await confirm({
                title: 'Replace tomorrow\'s main?',
                message: `${plan[nextDay].main.name} is already planned for tomorrow. Replace it with leftover ${dayPlan.main.name}?`,
                confirmLabel: 'Replace',
                destructive: true
            });
            if (!confirmed) return;
        }

        setPlan(prev => ({
            ...prev,
            [nextDay]: { ...prev[nextDay], main: dayPlan.main, mainIsLeftover: true }
        }));
    }

    async function saveWeeklyPlan() {
        try {
            const rowsToInsert = [];
            for (const day of weekDates) {
                const dayData = plan[day];
                if (!dayData) continue;
                if (dayData.main) rowsToInsert.push({ day_of_week: day, recipe_id: dayData.main.id, slot_type: 'main', planned_servings: globalPlannedServings, is_leftover: !!dayData.mainIsLeftover });
                if (dayData.side) rowsToInsert.push({ day_of_week: day, recipe_id: dayData.side.id, slot_type: 'side', planned_servings: globalPlannedServings });
                if (dayData.veg) rowsToInsert.push({ day_of_week: day, recipe_id: dayData.veg.id, slot_type: 'veg', planned_servings: globalPlannedServings });
            }
            // Supabase reports a failed delete/insert on `error`, not by throwing —
            // leaving it unchecked let a rejected write still fall through to
            // showSuccess below, so the plan looked saved when it was not.
            const { error: deleteError } = await supabase.from('plan_recipes').delete().in('day_of_week', weekDates);
            if (deleteError) throw deleteError;

            if (rowsToInsert.length > 0) {
                const { error: insertError } = await supabase.from('plan_recipes').insert(rowsToInsert);
                if (insertError) throw insertError;
            }

            showSuccess("Weekly plan saved.");
        } catch (error) {
            reportError('Failed to save the weekly plan:', error);
            showError("Failed to save: " + error.message);
        }
    }

    // --- SHOPPING LIST LOGIC ---
    // Shopping list items belong to a week only by their created_at stamp, so every
    // query against the table has to use these same bounds. Keep them in one place.
    const weekRange = () => [weekDates[0], `${weekDates[6]}T23:59:59`];

    async function fetchPermanentList() {
        const [firstDay, lastDay] = weekRange();
        const { data } = await supabase
            .from('shopping_list')
            .select('*')
            .gte('created_at', firstDay)
            .lte('created_at', lastDay)
            .order('created_at', { ascending: false });
        if (data) setPermanentList(data);
    }

// 1. Get all ingredients for the planned meals (Step 2 of your strategy)
    async function getWeeklyIngredients() {
        // One entry per planned slot, not per recipe: the same recipe on two days
        // is cooked twice, and each occasion is scaled on its own base_servings.
        const occurrences = [];
        const addSlot = (recipe) => {
            if (!recipe) return;
            occurrences.push({
                recipeId: recipe.id,
                batches: batchesFor(globalPlannedServings, recipe.base_servings)
            });
        };

        // Only the week on screen: `plan` can still hold days outside it.
        // A leftover main isn't a new purchase — it was already bought for the
        // day it's leftover from — so it's excluded here, not just scaled down.
        weekDates.forEach(dateStr => {
            const day = plan[dateStr];
            if (!day?.mainIsLeftover) addSlot(day?.main);
            addSlot(day?.side);
            addSlot(day?.veg);
        });

        if (occurrences.length === 0) {
            setShoppingList([]);
            return showError("Add some meals to your plan first!");
        }

        // recipe_id comes back so the rows can be matched to the slot that planned
        // them; the ids are deduped because one query covers every occurrence.
        const recipeIds = [...new Set(occurrences.map(o => o.recipeId))];
        const { data, error } = await supabase
            .from('recipe_ingredients')
            .select(`recipe_id, amount, ingredients:ingredient_id (name, unit_type)`)
            .in('recipe_id', recipeIds);

        if (error) return reportError('Failed to build the shopping list:', error);

        // Group ingredients so "Onion" doesn't appear 5 times
        const totals = sumWeeklyIngredients(occurrences, data);

        setShoppingList(Object.entries(totals).map(([name, info]) => ({
            name,
            display: `${roundAmount(info.amount)}${info.unit} ${name}`
        })));
    }

    // Re-adding an ingredient that is already on this week's list (e.g. after the
    // plan changed and its quantity went up) updates that row instead of
    // inserting a second "Oil" next to the old one. permanentList is already
    // scoped to the week on screen, so a name match there is the right row.
    async function addToPermanentList(itemName, amount) {
        const existing = permanentList.find(item => item.item_name === itemName);

        const { error } = existing
            ? await supabase
                .from('shopping_list')
                .update({ amount: amount })
                .eq('id', existing.id)
            : await supabase
                .from('shopping_list')
                .insert([{
                    item_name: itemName,
                    amount: amount,
                    is_bought: false,
                    created_at: new Date(weekDates[1]).toISOString()
                }]);
        if (!error) {
            fetchPermanentList();
        } else {
            reportError(`Could not add "${itemName}" to the shopping list:`, error);
            showError(`Could not add "${itemName}" to the shopping list: ${error.message}`);
        }
    }

    async function toggleBought(id, currentStatus) {
        await supabase.from('shopping_list').update({ is_bought: !currentStatus }).eq('id', id);
        fetchPermanentList();
    }
    // async function generateShoppingList() {
    //     const recipeIds = [];
    //     Object.values(plan).forEach(day => {
    //         if (day?.main) recipeIds.push(day.main.id);
    //         if (day?.side) recipeIds.push(day.side.id);
    //         if (day?.veg) recipeIds.push(day.veg.id);
    //     });
    //     const { data, error } = await supabase.from('recipe_ingredients').select(`amount, ingredients:ingredient_id (name, unit, stock_quantity)`).in('recipe_id', recipeIds);
    //     if (error) return;
    //     const totals = data.reduce((acc, item) => {
    //         if (!item.ingredients) return acc;
    //         const name = item.ingredients.name;
    //         if (!acc[name]) acc[name] = { amount: 0, unit: item.ingredients.unit || '', stock: item.ingredients.stock_quantity || 0 };
    //         acc[name].amount += (item.amount || 0);
    //         return acc;
    //     }, {});
    //     setShoppingList(Object.entries(totals).filter(([_, info]) => info.amount > info.stock).map(([name, info]) => ({ name, display: `${info.amount - info.stock} ${info.unit} ${name}` })));
    // }

    const changeWeek = (days) => {
        const newSunday = new Date(currentSunday);
        newSunday.setDate(newSunday.getDate() + days);
        setCurrentSunday(newSunday);
        setWeekDates(getWeekDaysFromSunday(newSunday));
    };

    const goToToday = () => {
        const sunday = getSundayOfCurrentWeek(new Date());
        setCurrentSunday(sunday);
        setWeekDates(getWeekDaysFromSunday(sunday));
    };

    const weeklyTotals = Object.values(dailyNutrition).reduce((acc, day) => ({
        calories: acc.calories + (day.calories || 0),
        protein: acc.protein + (day.protein || 0),
        fat: acc.fat + (day.fat || 0),
        fiber: acc.fiber + (day.fiber || 0),
    }), { calories: 0, protein: 0, fat: 0, fiber: 0 });

    const dailyAverage = {
        calories: (weeklyTotals.calories / 7) || 0,
        protein: (weeklyTotals.protein / 7) || 0,
        fat: (weeklyTotals.fat / 7) || 0,
        fiber: (weeklyTotals.fiber / 7) || 0,
    };

    // --- 5. Render ---
    return (
        <div className="max-w-7xl mx-auto p-4 md:px-8 pb-8">
            {/* Header Section */}
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-line mb-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <h2 className="text-2xl font-extrabold text-stone-900">Weekly Dinner Plan</h2>
                    <div className="flex items-center gap-2">
                        <button className="px-4 py-2 bg-stone-100 hover:bg-stone-200 rounded-lg text-sm font-medium" onClick={() => changeWeek(-7)}>Prev</button>
                        <button className="px-4 py-2 bg-accent-soft text-accent-dark hover:bg-accent-line rounded-lg text-sm font-bold" onClick={goToToday}>Today</button>
                        <button className="px-4 py-2 bg-stone-100 hover:bg-stone-200 rounded-lg text-sm font-medium" onClick={() => changeWeek(7)}>Next</button>
                    </div>
                </div>

                <div className="flex flex-wrap gap-3 mt-6">
                    <button className="bg-good hover:bg-good-dark text-white px-5 py-2 rounded-xl font-bold shadow-sm transition-all active:scale-95" onClick={saveWeeklyPlan}>Save Plan</button>
                    <button className={`border px-4 py-2 rounded-xl text-sm font-semibold ${showDailyNutrition ? 'bg-accent text-white' : 'bg-white'}`} onClick={() => setShowDailyNutrition(!showDailyNutrition)}>{showDailyNutrition ? 'Hide kcal' : 'Show kcal'}</button>
                    <button className={`border px-4 py-2 rounded-xl text-sm font-semibold ${showWeeklyStats ? 'bg-accent text-white' : 'bg-white'}`} onClick={() => setShowWeeklyStats(!showWeeklyStats)}>{showWeeklyStats ? 'Hide Stats' : 'Show Stats'}</button>

                    <div className="ml-auto flex items-center gap-2 bg-accent-soft px-4 py-2 rounded-xl border border-accent-line">
                        <label htmlFor="planned-servings" className="text-sm font-bold text-accent-dark uppercase tracking-tight">Planning for:</label>
                        <input
                            id="planned-servings"
                            type="number"
                            min="1"
                            value={globalPlannedServings}
                            onChange={(e) => setGlobalPlannedServings(parseInt(e.target.value) || 1)}
                            className="w-10 bg-transparent border-b-2 border-accent text-center font-bold text-accent-dark outline-none"
                        />
                        <span className="text-sm font-bold text-accent-dark">people</span>
                    </div>
                </div>
            </div>

            {/* Day picker — phone only. Taps the horizontal carousel below to that day. */}
            <div className="grid grid-cols-7 gap-1.5 mb-3 md:hidden">
                {weekDates.map(dateStr => {
                    const isToday = dateStr === todayStr;
                    return (
                        <button
                            key={dateStr}
                            onClick={() => scrollContainerRef.current?.querySelector(`[data-date="${dateStr}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' })}
                            className={`flex flex-col items-center py-1.5 rounded-lg text-[10px] font-bold transition-colors ${isToday ? 'bg-accent text-white' : 'bg-stone-100 text-stone-600'}`}
                        >
                            <span>{new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'narrow' })}</span>
                            <span>{new Date(dateStr + 'T00:00:00').getDate()}</span>
                        </button>
                    );
                })}
            </div>

            {/* Calendar Grid — a horizontal snap-scroll carousel on phone widths
                (stacking 7 full-width cards made "today" a scroll away), a plain
                grid from md up. */}
            <div
                ref={scrollContainerRef}
                className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2 -mx-4 px-4 md:mx-0 md:px-0 md:grid md:grid-cols-4 md:overflow-visible lg:grid-cols-7"
            >
                {weekDates.map(dateStr => {
                    const isToday = dateStr === todayStr;
                    const dayNutri = dailyNutrition[dateStr];
                    const dayPlan = plan[dateStr];

                    return (
                        <div key={dateStr} data-date={dateStr} className={`relative p-3 rounded-xl border-2 transition-all shrink-0 w-[82%] snap-center md:w-auto md:shrink ${isToday ? 'bg-accent-soft border-accent-line ring-2 ring-accent-line' : 'bg-white border-line hover:border-line'}`}>
                            <div className="text-center mb-3">
                                <div className="text-[10px] font-bold text-stone-600 uppercase">{new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' })}</div>
                                <div className="text-lg font-bold text-stone-900">{new Date(dateStr + 'T00:00:00').getDate()}</div>
                            </div>

                            {showDailyNutrition && dayNutri && dayNutri.calories > 0 && (
                                <div className="mb-3 p-2 bg-stone-50 rounded-lg border border-line text-center">
                                    <div className="text-xs font-bold text-stone-700">{dayNutri.calories.toFixed(0)} kcal</div>
                                </div>
                            )}

                            {dayPlan && dayPlan.main ? (
                                <div className="space-y-3">
                                    <div className="p-3 bg-white rounded-xl border border-line shadow-sm">
                                        <div className="font-display text-sm font-bold text-stone-800 leading-tight mb-1">{dayPlan.main?.name}</div>

                                        {/* Leftovers Logic */}
                                        {dayPlan.mainIsLeftover ? (
                                            <span className="inline-block bg-clay-soft text-clay-dark text-[10px] font-bold px-2 py-0.5 rounded-lg mt-1">
                                                Leftover
                                            </span>
                                        ) : (() => {
                                            const base = dayPlan.main.base_servings || 1;
                                            const leftovers = base - globalPlannedServings;
                                            if (leftovers <= 0) return null;
                                            const hasNextDay = weekDates.indexOf(dateStr) < weekDates.length - 1;
                                            return (
                                                <div className="flex flex-wrap items-center gap-1 mt-1">
                                                    <span className="inline-block bg-clay-soft text-clay-dark text-[10px] font-bold px-2 py-0.5 rounded-lg">
                                                        +{leftovers} Leftovers
                                                    </span>
                                                    {hasNextDay && (
                                                        <button
                                                            className="text-[9px] font-bold px-2 py-0.5 bg-stone-50 text-stone-600 hover:bg-good-soft hover:text-good rounded-lg transition-colors"
                                                            onClick={() => useLeftoversForNextDay(dateStr)}
                                                        >
                                                            Use for tomorrow →
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })()}

                                        {dayPlan.side && <div className="text-[11px] text-stone-600 mt-2 truncate"><span className="text-stone-600">Side</span> {dayPlan.side.name}</div>}
                                        {dayPlan.veg && <div className="text-[11px] text-stone-600 mt-0.5 truncate"><span className="text-stone-600">Veg</span> {dayPlan.veg.name}</div>}

                                        <div className="mt-3 pt-2 border-t border-stone-50 space-y-2">
                                            {dayPlan.main?.type !== 'full_meal' && (
                                                <>
                                                    {!dayPlan.side && (
                                                        <div className="space-y-1">
                                                            <select
                                                                aria-label={`Choose a side dish for ${dateStr}`}
                                                                className="w-full text-[9px] p-1.5 bg-stone-50 border border-line rounded-lg outline-none"
                                                                onChange={(e) => setComponentForDay(dateStr, 'side', e.target.value)}
                                                            >
                                                                <option value="">Side...</option>
                                                                {recipes.filter(r => r.type === 'side').map(r => (
                                                                    <option key={r.id} value={r.id}>{r.name}</option>
                                                                ))}
                                                            </select>
                                                            <button
                                                                className="w-full text-[9px] font-bold py-1 bg-stone-50 text-stone-600 hover:bg-good-soft hover:text-good rounded transition-colors"
                                                                onClick={() => addComponentToDay(dateStr, 'side', 'side')}
                                                            >Random Side</button>
                                                        </div>
                                                    )}
                                                    {!dayPlan.veg && (
                                                        <div className="space-y-1">
                                                            <select
                                                                aria-label={`Choose a vegetable side for ${dateStr}`}
                                                                className="w-full text-[9px] p-1.5 bg-stone-50 border border-line rounded-lg outline-none"
                                                                onChange={(e) => setComponentForDay(dateStr, 'veg', e.target.value)}
                                                            >
                                                                <option value="">Veg...</option>
                                                                {recipes.filter(r => r.type === 'vegetable_side').map(r => (
                                                                    <option key={r.id} value={r.id}>{r.name}</option>
                                                                ))}
                                                            </select>
                                                            <button
                                                                className="w-full text-[9px] font-bold py-1 bg-stone-50 text-stone-600 hover:bg-good-soft hover:text-good rounded transition-colors"
                                                                onClick={() => addComponentToDay(dateStr, 'veg', 'vegetable_side')}
                                                            >Random Veg</button>
                                                        </div>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    <button className="w-full text-[10px] font-bold text-red-400" onClick={() => setPlan(prev => ({ ...prev, [dateStr]: null }))}>Remove All</button>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    <select
                                        aria-label={`Choose a main dish for ${dateStr}`}
                                        className="w-full text-[10px] p-2 bg-stone-50 border border-line rounded-lg outline-none"
                                        onChange={(e) => setComponentForDay(dateStr, 'main', e.target.value)}
                                    >
                                        <option value="">Main...</option>
                                        {recipes.filter(r => r.type === 'main_dish' || r.type === 'full_meal').map(r => (
                                            <option key={r.id} value={r.id}>{r.name}</option>
                                        ))}
                                    </select>
                                    <button className="w-full text-[10px] font-bold py-2 bg-accent-soft text-accent hover:bg-accent-line rounded-lg" onClick={() => setRandomForDay(dateStr)}>Random</button>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Weekly Goal Progress Bars */}
            {showWeeklyStats && nutritionalGoals && (
                <div className="mt-8 bg-white p-6 rounded-2xl border border-line shadow-sm">
                    <h3 className="text-lg font-black text-stone-900 mb-4 tracking-tighter">Weekly Summary (Per Person)</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {/* Calories */}
                        <div className="bg-stone-50 p-4 rounded-xl border border-line">
                            <div className="flex justify-between items-start mb-1">
                                <span className="text-[10px] font-bold text-stone-600 uppercase">Avg Calories</span>
                                <span className="text-[10px] font-bold text-black bg-stone-200 px-1.5 py-0.5 rounded">Goal: {nutritionalGoals.target_calories}</span>
                            </div>
                            <div className={`text-xl font-bold ${dailyAverage.calories > nutritionalGoals.target_calories ? 'text-bad' : 'text-good'}`}>
                                {dailyAverage.calories.toFixed(0)}
                            </div>
                            <div className="w-full h-2 bg-stone-200 rounded-full mt-2 overflow-hidden">
                                <div
                                    className={`h-full transition-all duration-700 ${dailyAverage.calories > nutritionalGoals.target_calories ? 'bg-bad' : 'bg-good'}`}
                                    style={{ width: `${Math.min((dailyAverage.calories / nutritionalGoals.target_calories) * 100, 100)}%` }}
                                ></div>
                            </div>
                        </div>

                        {/* Protein */}
                        <div className="bg-stone-50 p-4 rounded-xl border border-line">
                            <div className="flex justify-between items-start mb-1">
                                <span className="text-[10px] font-bold text-stone-600 uppercase">Avg Protein</span>
                                <span className="text-[10px] font-bold text-black bg-stone-200 px-1.5 py-0.5 rounded">Goal: {nutritionalGoals.min_protein}g</span>
                            </div>
                            <div className={`text-xl font-bold ${dailyAverage.protein >= nutritionalGoals.min_protein ? 'text-good' : 'text-warn'}`}>
                                {dailyAverage.protein.toFixed(1)}g
                            </div>
                            <div className="w-full h-2 bg-stone-200 rounded-full mt-2 overflow-hidden">
                                <div
                                    className={`h-full transition-all duration-700 ${dailyAverage.protein >= nutritionalGoals.min_protein ? 'bg-good' : 'bg-warn'}`}
                                    style={{ width: `${Math.min((dailyAverage.protein / nutritionalGoals.min_protein) * 100, 100)}%` }}
                                ></div>
                            </div>
                        </div>

                        {/* Fiber */}
                        <div className="bg-stone-50 p-4 rounded-xl border border-line">
                            <div className="flex justify-between items-start mb-1">
                                <span className="text-[10px] font-bold text-stone-600 uppercase">Avg Fiber</span>
                                <span className="text-[10px] font-bold text-black bg-stone-200 px-1.5 py-0.5 rounded">Goal: {nutritionalGoals.min_fiber}g</span>
                            </div>
                            <div className={`text-xl font-bold ${dailyAverage.fiber >= nutritionalGoals.min_fiber ? 'text-good' : 'text-warn'}`}>
                                {dailyAverage.fiber.toFixed(1)}g
                            </div>
                            <div className="w-full h-2 bg-stone-200 rounded-full mt-2 overflow-hidden">
                                <div
                                    className={`h-full transition-all duration-700 ${dailyAverage.fiber >= nutritionalGoals.min_fiber ? 'bg-good' : 'bg-warn'}`}
                                    style={{ width: `${Math.min((dailyAverage.fiber / nutritionalGoals.min_fiber) * 100, 100)}%` }}
                                ></div>
                            </div>
                        </div>

                        {/* Fat. A ceiling like calories, so exceeding it is what
                            reads as bad, unlike protein and fiber above. */}
                        <div className="bg-stone-50 p-4 rounded-xl border border-line">
                            <div className="flex justify-between items-start mb-1">
                                <span className="text-[10px] font-bold text-stone-600 uppercase">Avg Fat</span>
                                <span className="text-[10px] font-bold text-black bg-stone-200 px-1.5 py-0.5 rounded">Goal: {nutritionalGoals.max_fat}g</span>
                            </div>
                            <div className={`text-xl font-bold ${dailyAverage.fat > nutritionalGoals.max_fat ? 'text-bad' : 'text-good'}`}>
                                {dailyAverage.fat.toFixed(1)}g
                            </div>
                            <div className="w-full h-2 bg-stone-200 rounded-full mt-2 overflow-hidden">
                                <div
                                    className={`h-full transition-all duration-700 ${dailyAverage.fat > nutritionalGoals.max_fat ? 'bg-bad' : 'bg-good'}`}
                                    style={{ width: `${Math.min((dailyAverage.fat / nutritionalGoals.max_fat) * 100, 100)}%` }}
                                ></div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* THE SHOPPING COMMAND CENTER */}
            <div className="mt-12 border-t border-line pt-12">
                {/* Header Row */}
                <div className="mb-8 text-center md:text-left">
                    <h3 className="text-2xl font-black text-stone-900 tracking-tight">Shopping Manager</h3>
                    <p className="text-stone-600 font-medium">Review your week and build your final grocery list</p>
                </div>

                <div className="flex flex-col md:flex-row gap-8 items-start">

                    {/* LEFT COLUMN: Ingredient Review */}
                    <div className="flex-1 w-full">
                        <button
                            className="w-full bg-white border-2 border-accent text-accent hover:bg-accent-soft px-6 py-4 rounded-2xl font-bold transition-all active:scale-95 mb-6 shadow-sm"
                            onClick={getWeeklyIngredients}
                        >
                            Generate Review from Plan
                        </button>

                        <div className="space-y-3 max-h-[600px] overflow-y-auto pr-2 custom-scrollbar">
                            {shoppingList.length === 0 && (
                                <div className="text-center py-10 bg-white rounded-2xl border border-dashed border-line text-stone-600 font-medium">
                                    Click the button above to see what you need...
                                </div>
                            )}
                            {shoppingList.map((item, index) => (
                                <div key={index} className="flex items-center justify-between bg-white p-4 rounded-2xl border border-line shadow-sm group hover:border-accent-line transition-all">
                                    <span className="font-bold text-stone-700 capitalize leading-tight">{item.display}</span>
                                    <button
                                        onClick={() => addToPermanentList(item.name, item.display)}
                                        className="bg-good-soft text-good hover:bg-good hover:text-white px-4 py-2 rounded-xl text-[10px] font-bold transition-all active:scale-90 shadow-sm uppercase tracking-wider"
                                    >
                                        + Add
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* RIGHT COLUMN: Final List (Matches Height & Light Theme) */}
                    <div className="w-full md:w-96 bg-white rounded-2xl p-6 border border-line shadow-lg self-start sticky top-8">
                        <div className="flex justify-between items-center mb-6">
                            <h3 className="text-stone-900 font-black text-lg tracking-tight">Final List</h3>
                            <span className="bg-stone-100 text-stone-600 text-[10px] font-bold px-2 py-1 rounded-lg uppercase">
                    {permanentList.length} items
                </span>
                        </div>

                        <div className="space-y-3">
                            {permanentList.length === 0 ? (
                                <div className="flex flex-col items-center gap-2 py-12 text-center border-2 border-dashed border-line rounded-2xl animate-in fade-in duration-500">
                                    <span className="text-3xl" aria-hidden="true">🛒</span>
                                    <p className="text-stone-600 text-xs font-medium">Your list is empty. Add items from the left!</p>
                                </div>
                            ) : (
                                permanentList.map((item) => (
                                    <div
                                        key={item.id}
                                        onClick={() => toggleBought(item.id, item.is_bought)}
                                        className={`flex items-start gap-3 p-3 rounded-xl border transition-all cursor-pointer group 
                                ${item.is_bought ? 'bg-stone-50 border-transparent' : 'bg-white border-stone-50 hover:border-accent-line shadow-sm'}`}
                                    >
                                        {/* Visual Checkbox */}
                                        <div className={`mt-0.5 w-5 h-5 rounded-lg border-2 flex-shrink-0 flex items-center justify-center transition-all 
                                ${item.is_bought ? 'bg-accent border-accent' : 'border-stone-300 group-hover:border-accent'}`}>
                                            {item.is_bought && (
                                                <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="M5 13l4 4L19 7" />
                                                </svg>
                                            )}
                                        </div>

                                        {/* Text Content with Strikethrough */}
                                        <div className="flex-1 min-w-0">
                                            <p className={`text-sm font-bold leading-tight truncate transition-all 
                                    ${item.is_bought ? 'text-stone-300 line-through decoration-accent/50 decoration-2' : 'text-stone-700'}`}>
                                                {item.item_name}
                                            </p>
                                            <p className={`text-[9px] font-bold uppercase tracking-tight 
                                    ${item.is_bought ? 'text-stone-200' : 'text-stone-600'}`}>
                                                {item.amount}
                                            </p>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>

                        {permanentList.length > 0 && (
                            <button
                                onClick={async () => {
                                    const weekLabel = new Date(weekDates[0] + 'T00:00:00').toLocaleDateString();
                                    const confirmed = await confirm({
                                        title: 'Clear the shopping list?',
                                        message: `All ${permanentList.length} items for the week of ${weekLabel} will be removed.`,
                                        confirmLabel: 'Clear list',
                                        destructive: true
                                    });
                                    if (!confirmed) return;

                                    const [firstDay, lastDay] = weekRange();
                                    const { error } = await supabase
                                        .from('shopping_list')
                                        .delete()
                                        .gte('created_at', firstDay)
                                        .lte('created_at', lastDay);

                                    if (error) {
                                        reportError('Failed to clear the list:', error);
                                        return showError("Failed to clear the list: " + error.message);
                                    }
                                    fetchPermanentList();
                                }}
                                className="w-full mt-8 py-3 text-[10px] font-bold text-stone-600 hover:text-bad hover:bg-bad-soft rounded-xl uppercase tracking-widest transition-all border border-transparent hover:border-bad-soft"
                            >
                                Clear All Items
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

export default MealPlan;