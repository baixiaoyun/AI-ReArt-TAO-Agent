// src/client/main.ts
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000');

const inputField = document.getElementById('user-input') as HTMLInputElement;
const submitButton = document.getElementById('submit-button') as HTMLButtonElement;
const responseContainer = document.getElementById('response-container') as HTMLDivElement;

submitButton.addEventListener('click', () => {
    const userInput = inputField.value;
    if (userInput) {
        socket.emit('userMessage', userInput);
        inputField.value = '';
    }
});

socket.on('botResponse', (response: string) => {
    const responseElement = document.createElement('div');
    responseElement.textContent = response;
    responseContainer.appendChild(responseElement);
});