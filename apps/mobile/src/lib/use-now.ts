import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { todayIn } from '@outpost/validation';
import { CITY_TIME_ZONE } from './format';
import { untilNextDay } from './home-week';

/**
 * The time, read again when Calgary's date changes, when the app comes back to the front and when
 * the person returns to the tab, so "Today" is never yesterday. `onNewDay` runs once per date.
 */
export function useNow(onNewDay: () => void): Date {
  const [now, setNow] = useState(() => new Date());
  const newDay = useRef(onNewDay);
  useEffect(() => {
    newDay.current = onNewDay;
  });

  const day = useRef(todayIn(CITY_TIME_ZONE, now));
  const read = useCallback(() => {
    const time = new Date();
    setNow(time);
    const today = todayIn(CITY_TIME_ZONE, time);
    if (today === day.current) return time;
    day.current = today;
    newDay.current();
    return time;
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // Set again after a pause too: a phone's timers stand still in the background.
    const start = () => {
      clearTimeout(timer);
      timer = setTimeout(start, untilNextDay(read()));
    };
    timer = setTimeout(start, untilNextDay(new Date()));
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') start();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [read]);

  useFocusEffect(
    useCallback(() => {
      read();
    }, [read]),
  );
  return now;
}
