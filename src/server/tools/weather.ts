import axios from "axios";

export interface WeatherResult {
  city: string;
  temperature: string;
  weather: string;
  humidity: string;
  wind: string;
}

export async function getWeather(city: string = "Beijing"): Promise<WeatherResult> {
  try {
    const response = await axios.get(
      `https://wttr.in/${encodeURIComponent(city)}?format=j1`,
      { timeout: 8000 }
    );
    const data = response.data;
    const current = data.current_condition[0];
    const area = data.nearest_area[0];

    return {
      city: area.areaName[0].value || city,
      temperature: `${current.temp_C}°C`,
      weather: current.weatherDesc[0].value,
      humidity: `${current.humidity}%`,
      wind: `${current.windspeedKmph} km/h`,
    };
  } catch (error) {
    return {
      city,
      temperature: "获取失败",
      weather: "网络异常，无法获取天气",
      humidity: "-",
      wind: "-",
    };
  }
}
