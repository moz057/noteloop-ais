export const sampleNotes = `Newton’s laws of motion describe how forces affect objects.

First law: An object at rest stays at rest, and a moving object maintains its speed and direction, unless a net external force acts on it. This tendency is called inertia.

Second law: Net force equals mass times acceleration (F = ma). The acceleration is in the direction of the net force. If the same force is applied to two objects, the more massive object accelerates less.

Third law: If one object exerts a force on another, the second exerts an equal force in the opposite direction on the first. The forces act on different objects.

Forces are measured in newtons (N), mass in kilograms (kg), and acceleration in meters per second squared (m/s²).`;

export const sampleQuiz = {
  status: 'ok',
  title: 'Newton’s laws of motion',
  message: '',
  questions: [
    {
      prompt: 'What happens to a moving object when the net external force on it is zero?',
      options: ['It gradually slows down.', 'It keeps the same speed and direction.', 'It changes direction.', 'It accelerates in its current direction.'],
      answerIndex: 1,
      explanation: 'First, check whether there is a net force. Since it is zero, Newton’s first law says the object keeps both its speed and its direction.',
    },
    {
      prompt: 'A net force of 12 N acts on a 4 kg object. What is its acceleration?',
      options: ['48 m/s²', '8 m/s²', '0.33 m/s²', '3 m/s²'],
      answerIndex: 3,
      explanation: 'Start with F = ma and rearrange it to a = F ÷ m. Dividing 12 N by 4 kg gives 3 m/s².',
    },
    {
      prompt: 'The same net force is applied to a light cart and a heavy cart. Which cart accelerates more?',
      options: ['The light cart', 'The heavy cart', 'Both accelerate equally.', 'Neither cart accelerates.'],
      answerIndex: 0,
      explanation: 'The two carts have the same force, so compare their masses using a = F ÷ m. Dividing by the smaller mass gives the light cart a larger acceleration.',
    },
    {
      prompt: 'A swimmer pushes water backward. What is the matching force in this interaction?',
      options: ['The swimmer pushes the water forward.', 'The water pushes itself forward.', 'The water pushes the swimmer forward.', 'The swimmer pushes themselves backward.'],
      answerIndex: 2,
      explanation: 'Identify the two objects in the interaction: the swimmer and the water. Newton’s third law reverses both the direction and which object receives the force.',
    },
    {
      prompt: 'Which quantity is measured in newtons?',
      options: ['Mass', 'Force', 'Acceleration', 'Speed'],
      answerIndex: 1,
      explanation: 'In F = ma, kilograms measure mass and meters per second squared measure acceleration. Their product gives the unit of force, the newton.',
    },
  ],
};
